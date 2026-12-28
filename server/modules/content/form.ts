import { groupModeLabels, sectionTitle } from '../../../shared/course.ts'
import { type Activity, activityForm, activityType, type Course, completionChoices, namesItself, newActivityForm, places } from '../../core/activities.ts'
import { restrictionChoices } from '../../core/availability.ts'
import { tracksCompletion } from '../../core/completion.ts'
import type { PersonContext } from '../../core/context.ts'
import { time } from '../../core/time.ts'

/** The form of a new activity (its type and the section it goes to) or of one that exists: what is in it and what can be chosen. */
export async function activityFormPage(ctx: PersonContext, course: Course, of: { activity: Activity } | { type: string; sectionId: number }) {
  const activity = 'activity' in of ? of.activity : null
  const type = activityType('activity' in of ? of.activity.type : of.type)
  const values = 'activity' in of ? await activityForm(ctx, of.activity) : await newActivityForm(ctx, course, of.type, of.sectionId)
  const [sections, zone, restrictions, groupings, finished] = await Promise.all([
    places(ctx, course.id, type.key),
    time.zoneOf(ctx),
    restrictionChoices(ctx, course, activity?.id),
    ctx.db.selectFrom('groupings').select(['id as value', 'name as label']).where('course_id', '=', course.id).orderBy('name').execute(),
    activity &&
      ctx.db
        .selectFrom('activity_completions')
        .select(({ fn }) => fn.countAll<number>().as('count'))
        .where('activity_id', '=', activity.id)
        .executeTakeFirst(),
  ])
  const name = (id: number | null, section = sections.find((one) => one.id === id)) => (section ? sectionTitle(section, course, zone, section.parent_title) : '')

  return {
    values,
    title: activity?.title ?? null,
    type: { key: type.key, label: type.label, icon: type.icon, category: type.category, showsInline: type.showsInline },
    course: { id: course.id, code: course.code },
    /** A name is asked for, and not taken from the text. */
    needsName: !namesItself(type),
    isSubsection: type.key === 'subsection',
    dateLabels: type.dateLabels,
    placesDates: type.placesDates,
    sections: sections.map((section) => ({ value: section.id, label: section.around_id === null ? name(section.id) : `${name(section.around_id)} / ${section.parent_title}` })),
    groupModes: course.group_mode_forced || !type.usesGroups ? null : groupModeLabels,
    groupings,
    restrictions,
    completion:
      type.completionRules.some((rule) => rule !== 'none') && (await tracksCompletion(ctx, course))
        ? {
            rules: completionChoices(type).map((rule) => ({ value: rule, label: rule === 'none' ? 'Completion is not tracked' : type.completionLabel(rule) })),
            finished: finished?.count ?? 0,
          }
        : null,
  }
}
