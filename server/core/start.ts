import { z } from 'zod'
import type { CourseStart, Start } from '../../shared/start.ts'
import { findCourse } from '../rights/facts.ts'
import { allow, course as courseRights, isAdmin, managesSite } from '../rights/index.ts'
import type { Context, PersonContext } from './context.ts'
import { found } from './errors.ts'
import { files, limitMb } from './files.ts'
import * as menus from './menus.ts'
import { modules } from './module.ts'
import { settings } from './settings.ts'
import { siteImages } from './site-images.ts'
import { time } from './time.ts'
import { always, person, router } from './trpc.ts'
import { isClosed, maintenanceAt, nextStep } from './visit.ts'

async function siteOf(ctx: Context): Promise<Start['site']> {
  const all = await settings.all(ctx)
  const ofModules = await Promise.all(modules().map((module) => module.start?.(ctx)))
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
      maintenance: { at: (await maintenanceAt(ctx))?.toISOString() ?? null, on: await isClosed(ctx) },
      maxUploadMb: await limitMb(ctx),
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
  course: person.input(z.object({ courseId: z.number().int().positive() })).query(async ({ ctx, input }): Promise<CourseStart> => {
    const row = found(await findCourse(ctx, input.courseId))
    allow(await courseRights.view(ctx, row))
    const { title, code } = await ctx.db.selectFrom('courses').select(['title', 'code']).where('id', '=', row.id).executeTakeFirstOrThrow()
    return { id: row.id, title, code, canEdit: (await courseRights.update(ctx, row)) === 'yes', menu: await menus.courseMenu(ctx, row) }
  }),
})
