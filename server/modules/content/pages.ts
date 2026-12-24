import { isCurrentSection, isGeneral, sectionTitle } from '../../../shared/course.ts'
import { type Activity, activityTypeOf, type Course, offeredTypes } from '../../core/activities.ts'
import { rulesOf } from '../../core/availability.ts'
import { progress } from '../../core/completion.ts'
import type { PersonContext } from '../../core/context.ts'
import { contents, type ListedActivity, neighbours } from '../../core/outline.ts'
import { settings } from '../../core/settings.ts'
import { time } from '../../core/time.ts'
import { canMark, canTeach, learnsIn } from '../../rights/index.ts'
import { completionViews } from './completion.ts'

/** The page around an activity. Title and tabs come from core.activity. */
export async function activityPage(ctx: PersonContext, course: Course, activity: Activity) {
  const type = activityTypeOf(activity)
  const [rules, leavesOut, completion, around, learner] = await Promise.all([
    rulesOf(ctx, [course.id], ctx.user.id),
    type.leavesOut?.(ctx, activity),
    completionViews(ctx, course, [activity]),
    (await settings.get(ctx, 'linear_navigation')) ? neighbours(ctx, course, activity.id) : { previous: null, next: null },
    learnsIn(ctx, course),
  ])
  const link = (other: ListedActivity | null) => other && { id: other.id, title: other.title }
  const { opens_at, due_at, closes_at, extended_until } = rules.dates(activity, ctx.user.id)
  return {
    /** Its page is the course page. */
    leadsTo: activity.type === 'subsection' ? `/courses/${course.id}#activity-${activity.id}` : null,
    hideTitle: leavesOut?.title ?? false,
    intro: leavesOut?.description ? null : activity.intro,
    dates: { opens_at, due_at, closes_at, extended_until },
    showDates: course.show_dates || extended_until !== null,
    isClosed: learner && rules.state(activity, ctx.user.id) === 'closed',
    reasons: rules.check(activity, ctx.user.id).reasons,
    completion: completion(activity, true),
    previous: link(around.previous),
    next: link(around.next),
  }
}

// shortcut: sections with their activities, completion and "Add" only. The course page of Noodle 1 also moves, renames, hides, copies, deletes and
// restores, shows one section at a time, dates and texts printed on the page. The builder of this module puts all of that here.
export async function coursePage(ctx: PersonContext, course: Course) {
  const [sections, staff, learner, canEdit, zone] = await Promise.all([contents(ctx, course), canMark(ctx, course), learnsIn(ctx, course), canTeach(ctx, course), time.zoneOf(ctx)])
  const all = sections.flatMap((section) => section.activities.flatMap((activity) => [activity, ...(activity.subsection?.activities ?? [])]))
  const [completion, direct, offered, done] = await Promise.all([
    completionViews(ctx, course, all),
    directLinks(ctx, all),
    canEdit ? offeredTypes(ctx) : [],
    progress(ctx, [course.id], ctx.user.id),
  ])

  const row = (activity: ListedActivity) => {
    const { label, icon, category, readsEarly } = activityTypeOf(activity)
    const waits = activity.opens_at !== null && activity.opens_at > new Date() && !readsEarly
    const canOpen = staff || (activity.access.open && !waits)
    return {
      id: activity.id,
      title: activity.title,
      type: { label, icon, category },
      /** Where its name leads. Null until it opens. */
      link: canOpen ? (direct.get(activity.id) ?? { url: `/activities/${activity.id}`, isPage: true, newTab: false }) : null,
      isVisible: activity.is_visible,
      indent: activity.indent,
      intro: canOpen && activity.show_description ? activity.intro : null,
      isLocked: !activity.access.open,
      reasons: activity.access.reasons,
      completion: completion(activity, canOpen),
    }
  }
  const count = done.get(course.id)
  return {
    title: course.title,
    code: course.code,
    isPublished: course.is_published,
    hasEnded: learner && course.ends_at !== null && course.ends_at <= new Date(),
    progress: learner && count && count.tracked > 0 ? count : null,
    offered: offered
      .filter((type) => type.key !== 'subsection')
      .map(({ key, label, icon }) => ({ key, label, icon }))
      .sort((one, other) => one.label.localeCompare(other.label)),
    sections: sections.map((section) => ({
      id: section.id,
      title: sectionTitle(section, course, zone),
      isGeneral: isGeneral(section),
      isVisible: section.is_visible,
      isCurrent: isCurrentSection(section, course, zone),
      isLocked: !section.access.open,
      reasons: section.access.reasons,
      summary: section.access.open ? section.summary : null,
      activities: section.activities.map((activity) => ({ ...row(activity), inside: activity.subsection?.activities.map(row) ?? [] })),
    })),
  }
}

/** Activities that lead somewhere else at once, by id. One question for each type, however many there are. */
async function directLinks(ctx: PersonContext, activities: Activity[]): Promise<Map<number, { url: string; isPage: false; newTab: boolean }>> {
  const byType = [...Map.groupBy(activities, (activity) => activity.type)]
  const found = await Promise.all(
    byType.map(([type, some]) =>
      activityTypeOf({ type }).opensDirectly?.(
        ctx,
        some.map((activity) => activity.id),
      ),
    ),
  )
  return new Map(found.flatMap((some) => [...(some ?? [])].map(([id, { newTab }]) => [id, { url: `/activities/${id}/open`, isPage: false, newTab }] as const)))
}
