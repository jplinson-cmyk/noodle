import { z } from 'zod'
import { nameInput, sectionInput } from '../../../shared/content.ts'
import { groupModes, isGeneral, sectionTitle } from '../../../shared/course.ts'
import { type Activity, activityTypeOf, type Course, createActivity, newActivityForm, type Section } from '../../core/activities.ts'
import { cleanRestrictions, restrictionChoices, restrictionsForForm } from '../../core/availability.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { conflict, fieldErrors, found, missing, refuse } from '../../core/errors.ts'
import * as outline from '../../core/outline.ts'
import { time } from '../../core/time.ts'
import { person } from '../../core/trpc.ts'
import { activity as activityRights, allow } from '../../rights/index.ts'
import { activityToChange, courseToChange, sectionToChange } from './find.ts'

/** Changing a course on its own page and from the course index. Each procedure asks for the right to change what it is given. */

const id = z.number().int().min(0)
const inCourse = z.object({ courseId: id })
const inSection = z.object({ sectionId: id })
const inActivity = z.object({ activityId: id })
const step = z.union([z.literal(-1), z.literal(1)])
const ids = z
  .array(id)
  .min(1)
  .max(500)
  .transform((all) => [...new Set(all)])
/** What was ticked under "Bulk actions": sections or activities, never both. */
const picked = inCourse.extend({ kind: z.enum(['section', 'activity']), ids })

const titleOf = async (ctx: PersonContext, course: Course, section: Section) => sectionTitle(section, course, await time.zoneOf(ctx))

const nested = 'A subsection cannot go inside another subsection.'

/** What keeps an activity from being deleted, or null when it is gone. */
type Kept = 'inside' | 'missing' | 'work' | null
async function remove(ctx: PersonContext, activity: Activity): Promise<Kept> {
  if (await outline.deleteActivity(ctx, activity)) return null
  if (activityTypeOf(activity).missing) return 'missing'
  return activity.type === 'subsection' ? 'inside' : 'work'
}

/** All or nothing. General is left out: it cannot be hidden, copied or deleted. */
async function each(
  ctx: PersonContext,
  { courseId, kind, ids }: z.output<typeof picked>,
  work: { section: (ctx: PersonContext, section: Section) => Promise<unknown>; activity: (ctx: PersonContext, activity: Activity) => Promise<unknown> },
) {
  await courseToChange(ctx, courseId)
  await inTransaction(ctx, async (ctx) => {
    for (const id of ids) {
      if (kind === 'activity') await work.activity(ctx, await activityToChange(ctx, id, courseId))
      else {
        const { section } = await sectionToChange(ctx, id)
        if (section.course_id !== courseId) missing()
        if (!isGeneral(section)) await work.section(ctx, section)
      }
    }
  })
}

const sections = {
  addSection: person.input(inCourse.extend({ position: z.number().int().min(1).nullable() })).mutation(async ({ ctx, input }) => {
    const course = await courseToChange(ctx, input.courseId)
    return { title: await titleOf(ctx, course, await outline.addSection(ctx, course.id, input.position)) }
  }),

  changeSection: person
    .input(inSection.extend({ title: nameInput.optional(), is_visible: z.boolean().optional(), is_highlighted: z.boolean().optional() }))
    .mutation(async ({ ctx, input: { sectionId, ...change } }) => {
      const { section } = await sectionToChange(ctx, sectionId)
      await outline.changeSection(ctx, section, change)
    }),

  sectionForm: person.input(inSection).query(async ({ ctx, input }) => {
    const { section, course } = await sectionToChange(ctx, input.sectionId)
    return {
      values: { title: section.title, summary: section.summary, availability: await restrictionsForForm(ctx, section.availability) },
      defaultTitle: await titleOf(ctx, course, { ...section, title: '' }),
      // General is the introduction of the page, so it is always open.
      restrictions: isGeneral(section) ? null : await restrictionChoices(ctx, course),
    }
  }),

  saveSection: person.input(sectionInput.extend(inSection.shape)).mutation(async ({ ctx, input }) => {
    const { section } = await sectionToChange(ctx, input.sectionId)
    await outline.changeSection(ctx, section, {
      title: input.title,
      summary: input.summary || null,
      availability: isGeneral(section) ? null : await cleanRestrictions(ctx, section.course_id, input.availability),
    })
  }),

  /** One place up or down, with the arrow keys. */
  moveSection: person.input(inSection.extend({ step })).mutation(async ({ ctx, input }) => {
    const { section } = await sectionToChange(ctx, input.sectionId)
    await outline.moveSection(ctx, section, input.step)
  }),

  /** Dropped by hand. position counts from 1, as "Section 1" does. */
  placeSection: person.input(inSection.extend({ position: z.number().int().min(1) })).mutation(async ({ ctx, input }) => {
    const { section } = await sectionToChange(ctx, input.sectionId)
    await outline.placeSection(ctx, section, input.position)
  }),

  duplicateSection: person.input(inSection).mutation(async ({ ctx, input }) => {
    const { section, course } = await sectionToChange(ctx, input.sectionId)
    return { title: await titleOf(ctx, course, await outline.duplicateSection(ctx, section)) }
  }),

  deleteSection: person.input(inSection).mutation(async ({ ctx, input }) => {
    const { section } = await sectionToChange(ctx, input.sectionId)
    if (isGeneral(section)) refuse()
    if (!(await outline.deleteSection(ctx, section))) conflict('Move or delete the activities in this section first.')
  }),

  restoreSection: person.input(inSection).mutation(async ({ ctx, input }) => {
    const { section } = await sectionToChange(ctx, input.sectionId, 'deleted')
    await outline.restoreSection(ctx, section)
  }),
}

const activities = {
  /** Starts with a name to change on the page, as a section does. */
  addSubsection: person.input(inSection).mutation(async ({ ctx, input }) => {
    const { section, course } = await sectionToChange(ctx, input.sectionId)
    const form = await newActivityForm(ctx, course, 'subsection', section.id)
    const { title } = await createActivity(ctx, course.id, 'subsection', { ...form, title: 'New subsection', group_mode: 'none', grouping_id: null })
    return { title }
  }),

  changeActivity: person
    .input(
      inActivity.extend({
        title: nameInput.optional(),
        is_visible: z.boolean().optional(),
        indent: z.number().int().optional(),
        group_mode: z.enum(groupModes).optional(),
      }),
    )
    .mutation(async ({ ctx, input: { activityId, ...change } }) => {
      const activity = await activityToChange(ctx, activityId)
      if (change.indent !== undefined && activity.type === 'subsection') fieldErrors({ indent: 'A subsection stays at the edge of its section.' })
      if (change.group_mode !== undefined && !activityTypeOf(activity).usesGroups) fieldErrors({ group_mode: 'Groups change nothing in this activity.' })
      await outline.quickChange(ctx, activity, change)
    }),

  /** One place up or down, with the arrow keys. */
  moveActivity: person.input(inActivity.extend({ step })).mutation(async ({ ctx, input }) => {
    await outline.moveActivity(ctx, await activityToChange(ctx, input.activityId), input.step)
  }),

  /** Dropped by hand into a section or subsection. position counts from 0. */
  placeActivity: person.input(inActivity.extend({ sectionId: id, position: z.number().int().min(0) })).mutation(async ({ ctx, input }) => {
    const activity = await activityToChange(ctx, input.activityId)
    const { section } = await sectionToChange(ctx, input.sectionId, 'place')
    if (!(await outline.placeActivity(ctx, activity, section, input.position))) conflict(nested)
  }),

  duplicateActivity: person.input(inActivity).mutation(async ({ ctx, input }) => {
    const { title } = await outline.duplicateActivity(ctx, await activityToChange(ctx, input.activityId))
    return { title }
  }),

  /** Work of people is never deleted, so the answer says what is still in it. */
  deleteActivity: person.input(inActivity).mutation(async ({ ctx, input }) => {
    const activity = await activityToChange(ctx, input.activityId)
    allow(await activityRights.delete(ctx, activity))
    return { kept: await remove(ctx, activity) }
  }),

  restoreActivity: person.input(inActivity).mutation(async ({ ctx, input }) => {
    const activity = found(await ctx.db.selectFrom('activities').selectAll().where('id', '=', input.activityId).where('deleted_at', 'is not', null).executeTakeFirst())
    allow(await activityRights.restore(ctx, activity))
    await outline.restoreActivity(ctx, activity)
  }),
}

const several = {
  showPicked: person.input(picked.extend({ is_visible: z.boolean() })).mutation(({ ctx, input }) =>
    each(ctx, input, {
      section: (ctx, section) => outline.changeSection(ctx, section, { is_visible: input.is_visible }),
      activity: (ctx, activity) => outline.quickChange(ctx, activity, { is_visible: input.is_visible }),
    }),
  ),

  /** left: activities whose add-on is not here cannot be copied. */
  duplicatePicked: person.input(picked).mutation(async ({ ctx, input }) => {
    let left = 0
    await each(ctx, input, {
      section: outline.duplicateSection,
      activity: async (ctx, activity) => (activityTypeOf(activity).missing ? left++ : outline.duplicateActivity(ctx, activity)),
    })
    return { left }
  }),

  /** kept: what still holds work or activities. */
  deletePicked: person.input(picked).mutation(async ({ ctx, input }) => {
    let kept = 0
    await each(ctx, input, {
      section: async (ctx, section) => void ((await outline.deleteSection(ctx, section)) || kept++),
      activity: async (ctx, activity) => {
        allow(await activityRights.delete(ctx, activity))
        if (await remove(ctx, activity)) kept++
      },
    })
    return { kept }
  }),

  /** Puts sections after another one, in the order they were given. After General is the first place. */
  moveSections: person.input(inCourse.extend({ ids, afterId: id })).mutation(async ({ ctx, input }) => {
    let { section: target } = await sectionToChange(ctx, input.afterId)
    if (target.course_id !== input.courseId) missing()
    await outline.reorder(ctx, input.courseId, async (ctx) => {
      for (const id of input.ids) {
        const { section } = await sectionToChange(ctx, id)
        if (section.course_id !== input.courseId) missing()
        const order = await ctx.db
          .selectFrom('sections')
          .select('id')
          .where('course_id', '=', input.courseId)
          .where('parent_activity_id', 'is', null)
          .where('deleted_at', 'is', null)
          .where('position', '>', 0)
          .where('id', '!=', id)
          .orderBy('position')
          .orderBy('id')
          .execute()
        target = await outline.placeSection(ctx, section, order.findIndex((other) => other.id === target.id) + 2)
      }
    })
  }),

  /** Puts activities at the top of a section or subsection, or right after one of its activities, in the order they were given. */
  moveActivities: person.input(inCourse.extend({ ids, sectionId: id, afterId: id.nullable() })).mutation(async ({ ctx, input }) => {
    const { section } = await sectionToChange(ctx, input.sectionId, 'place')
    if (section.course_id !== input.courseId) missing()
    let { afterId } = input
    await outline.reorder(ctx, input.courseId, async (ctx) => {
      for (const id of input.ids) {
        const activity = await activityToChange(ctx, id, input.courseId)
        // Read again for each one, because every move shifts the rest.
        const others = await ctx.db
          .selectFrom('activities')
          .select('id')
          .where('section_id', '=', section.id)
          .where('deleted_at', 'is', null)
          .where('id', '!=', id)
          .orderBy('position')
          .orderBy('id')
          .execute()
        const after = others.findIndex((other) => other.id === afterId)
        // The activity to go after may have left meanwhile. Then the end is the nearest place.
        const position = afterId === null ? 0 : after < 0 ? others.length : after + 1
        if (!(await outline.placeActivity(ctx, activity, section, position))) conflict(nested)
        afterId = id
      }
    })
  }),
}

export const outlineProcedures = { ...sections, ...activities, ...several }
