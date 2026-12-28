import { sql } from 'kysely'
import { z } from 'zod'
import { sectionTitle } from '../../shared/course.ts'
import type { ActivityStart, CourseStart, Start } from '../../shared/start.ts'
import { findCourse } from '../rights/facts.ts'
import { activity as activityRights, allow, canMark, course as courseRights, isAdmin, isYes, managesSite } from '../rights/index.ts'
import { activityTypeOf, findActivity } from './activities.ts'
import type { Context, PersonContext } from './context.ts'
import { found } from './errors.ts'
import { files, limitMb } from './files.ts'
import * as menus from './menus.ts'
import { modules } from './module.ts'
import { settings } from './settings.ts'
import { siteImages } from './site-images.ts'
import { time } from './time.ts'
import { always, person, router } from './trpc.ts'
import { closedText, isClosed, maintenanceAt, nextStep } from './visit.ts'

async function siteOf(ctx: Context): Promise<Start['site']> {
  const all = await settings.all(ctx)
  const ofModules = await Promise.all(modules().map((module) => module.start?.(ctx)))
  const closed = await isClosed(ctx)
  return Object.assign(
    {
      name: all.site_name,
      shortName: all.site_short_name,
      zone: all.timezone,
      logo: await siteImages.url(ctx, 'logo'),
      logoCompact: await siteImages.url(ctx, 'logo_compact'),
      favicon: await siteImages.url(ctx, 'favicon'),
      loginBackground: await siteImages.url(ctx, 'login_background'),
      welcome: all.welcome_message,
      summary: all.front_summary,
      supportEmail: all.support_email,
      hasPolicies: false,
      registrationOpen: all.registration_open,
      myCourses: all.my_courses_enabled,
      colourModes: all.colour_modes,
      brand: all.brand_colour,
      theme: null,
      menu: all.custom_menu,
      maintenance: { at: (await maintenanceAt(ctx))?.toISOString() ?? null, on: closed, message: closed ? await closedText(ctx) : '' },
      maxUploadMb: await limitMb(ctx),
      home: all.default_home === 'site' ? '/' : all.default_home === 'courses' && all.my_courses_enabled ? '/my/courses' : '/dashboard',
    } satisfies Start['site'],
    ...ofModules,
  )
}

async function personOf(ctx: PersonContext): Promise<NonNullable<Start['person']>> {
  const { user } = ctx
  const step = await nextStep(ctx)
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    picture: user.avatar_file_id === null ? null : files.url({ id: user.avatar_file_id }),
    zone: await time.zoneOf(ctx),
    clock: await time.clockOf(ctx),
    isAdmin: isAdmin(user),
    managesSite: managesSite(user),
    verified: user.email_verified_at !== null,
    next: step?.url ?? null,
    mustProve: step?.proof ?? false,
  }
}

const isPerson = (ctx: Context): ctx is PersonContext => ctx.user !== null && ctx.session !== null

export const coreRouter = router({
  /** The site, who is logged in, and their menu. The first question of every page, also during maintenance. */
  start: always.query(async ({ ctx }): Promise<Start> => {
    const site = await siteOf(ctx)
    return isPerson(ctx) ? { site, person: await personOf(ctx), personMenu: menus.personMenu() } : { site, person: null, personMenu: [] }
  }),

  /** What stands around the pages of a course. */
  course: person.input(z.object({ courseId: z.number().int().min(0) })).query(async ({ ctx, input }): Promise<CourseStart> => {
    const row = found(await findCourse(ctx, input.courseId))
    allow(await courseRights.view(ctx, row))
    const { title, code } = await ctx.db.selectFrom('courses').select(['title', 'code']).where('id', '=', row.id).executeTakeFirstOrThrow()
    return { id: row.id, title, code, canEdit: isYes(await courseRights.update(ctx, row)), menu: await menus.courseMenu(ctx, row) }
  }),

  /** What stands above every page of an activity. <ActivityPage> asks for it. */
  activity: person.input(z.object({ activityId: z.number().int().min(0) })).query(async ({ ctx, input }): Promise<ActivityStart> => {
    const activity = await findActivity(ctx, input.activityId)
    allow(await activityRights.view(ctx, activity))
    const course = await ctx.db.selectFrom('courses').select(['id', 'code', 'format', 'starts_at', 'deleted_at']).where('id', '=', activity.course_id).executeTakeFirstOrThrow()
    // The inside of a subsection is no place on the course page, so the section around it counts.
    const section = await ctx.db
      .selectFrom('sections as own')
      .leftJoin('activities as parent', 'parent.id', 'own.parent_activity_id')
      .innerJoin('sections', (join) => join.on(({ eb, fn }) => eb('sections.id', '=', fn.coalesce('parent.section_id', 'own.id'))))
      .select(['sections.id', 'sections.title', 'sections.position', 'sections.parent_activity_id'])
      .select(sql<boolean>`own.is_visible and sections.is_visible and coalesce(parent.is_visible, true)`.as('is_visible'))
      .where('own.id', '=', activity.section_id)
      .executeTakeFirstOrThrow()

    const type = activityTypeOf(activity)
    const url = `/activities/${activity.id}`
    const isStaff = await canMark(ctx, course)
    const canEdit = isYes(await activityRights.update(ctx, activity))
    return {
      id: activity.id,
      title: activity.title,
      isVisible: activity.is_visible && section.is_visible,
      type: { key: type.key, label: type.label, icon: type.icon, category: type.category, missing: type.missing ?? false },
      course: { id: course.id, code: course.code },
      section: { id: section.id, title: sectionTitle(section, course, await time.zoneOf(ctx)) },
      isStaff,
      canEdit,
      tabs: isStaff
        ? [{ label: type.label, url }, ...(canEdit && !type.missing ? [{ label: 'Settings', url: `${url}/edit` }] : []), ...(await type.staffLinks(activity, ctx))]
        : [],
    }
  }),
})
