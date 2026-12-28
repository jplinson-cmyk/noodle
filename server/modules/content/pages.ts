import { type GroupMode, isCurrentSection, isGeneral, sectionTitle } from '../../../shared/course.ts'
import { type Activity, activityTypeOf, type Course, offeredTypes } from '../../core/activities.ts'
import { rulesOf } from '../../core/availability.ts'
import { progress } from '../../core/completion.ts'
import type { PersonContext } from '../../core/context.ts'
import { contents, type ListedActivity, type ListedSection, neighbours } from '../../core/outline.ts'
import { preferences } from '../../core/preferences.ts'
import { settings } from '../../core/settings.ts'
import { time } from '../../core/time.ts'
import { canMark, isYes, learnsIn, activity as rights } from '../../rights/index.ts'
import { unreadIn } from '../forums/tracking.ts'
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

const flat = (sections: ListedSection[]) => sections.flatMap((section) => section.activities.flatMap((activity) => [activity, ...(activity.subsection?.activities ?? [])]))

/** What the course page and the course index both show of a course, and a function that makes a row of an activity. */
async function outlineOf(ctx: PersonContext, course: Course) {
  const [sections, staff, zone, collapsed] = await Promise.all([
    contents(ctx, course),
    canMark(ctx, course),
    time.zoneOf(ctx),
    preferences.get<number[]>(ctx, ctx.user.id, collapsedIn(course.id), []),
  ])
  const all = flat(sections)
  const [completion, direct] = await Promise.all([completionViews(ctx, course, all), directLinks(ctx, all)])

  const row = (activity: ListedActivity) => {
    const { key, label, icon, category, readsEarly, showsInline, usesGroups, missing = false } = activityTypeOf(activity)
    const waits = activity.opens_at !== null && activity.opens_at > new Date() && !readsEarly
    const canOpen = staff || (activity.access.open && !waits)
    const url = showsInline ? `/courses/${course.id}#activity-${activity.id}` : `/activities/${activity.id}`
    return {
      id: activity.id,
      title: activity.title,
      type: { key, label, icon, category, showsInline, missing },
      /** Where its name leads. Null until it opens. */
      link: canOpen ? (direct.get(activity.id) ?? { url, isPage: true, newTab: false }) : null,
      isVisible: activity.is_visible,
      indent: activity.indent,
      /** Null where groups change nothing. */
      groupMode: staff && usesGroups ? (activity.group_mode as GroupMode) : null,
      completion: completion(activity, canOpen),
    }
  }

  const listed = <Row>(rowOf: (activity: ListedActivity) => Row) =>
    sections.map((section) => ({
      id: section.id,
      title: sectionTitle(section, course, zone),
      position: section.position,
      isGeneral: isGeneral(section),
      isVisible: section.is_visible,
      isCurrent: isCurrentSection(section, course, zone),
      isHighlighted: section.is_highlighted,
      isLocked: !section.access.open,
      isRestricted: section.access.reasons.length > 0,
      activities: section.activities.map((activity) => ({
        ...rowOf(activity),
        /** The section inside a subsection, with what is in it. */
        inside: activity.subsection && { id: activity.subsection.id, activities: activity.subsection.activities.map(rowOf) },
      })),
    }))

  return {
    ...{ sections, all, staff, row, listed },
    head: {
      isWeekly: course.format === 'weekly',
      /** The course decides the group mode of every activity. */
      groupModeForced: course.group_mode_forced,
      /** The page lists the sections, and each opens on its own. */
      oneSection: (course.format_options as FormatOptions | null)?.layout === 'one',
      collapsed,
    },
  }
}
type FormatOptions = { layout?: string; activity_id?: number | null }

export const collapsedIn = (courseId: number): string => `course.${courseId}.collapsed`

/** The drawer beside every page of a course. */
export async function courseIndex(ctx: PersonContext, course: Course) {
  const { head, listed, row } = await outlineOf(ctx, course)
  return { ...head, sections: listed(row) }
}

export async function coursePage(ctx: PersonContext, course: Course) {
  const [{ sections, all, staff, row, listed, head }, learner, done] = await Promise.all([outlineOf(ctx, course), learnsIn(ctx, course), progress(ctx, [course.id], ctx.user.id)])
  const [unread, single] = await Promise.all([
    unreadIn(
      ctx,
      all.filter((activity) => staff || activity.access.open),
    ),
    singleActivity(ctx, course),
  ])
  const now = new Date()

  const page = (activity: ListedActivity) => {
    const plain = row(activity)
    const { opens_at, due_at, closes_at, extended_until, access, state } = activity
    return {
      ...plain,
      intro: plain.link && (activity.show_description || plain.type.showsInline) ? activity.intro : null,
      dates: course.show_dates ? { opens_at, due_at, closes_at, extended_until } : null,
      // Not for somebody with an extension: for them it is still open.
      isClosed: closes_at !== null && closes_at <= now && state !== 'open',
      isLocked: !access.open,
      reasons: access.reasons,
      unread: unread.get(activity.id) ?? 0,
    }
  }
  const count = done.get(course.id)
  const texts = new Map(sections.map((section) => [section.id, section]))
  return {
    ...head,
    title: course.title,
    code: course.code,
    isStaff: staff,
    isLearner: learner,
    isPublished: course.is_published,
    hasEnded: learner && course.ends_at !== null && course.ends_at <= now,
    progress: learner && count && count.tracked > 0 ? count : null,
    /** A course of a single activity opens that activity. */
    leadsTo: single,
    sections: listed(page).map((section) => {
      const { access, summary, title } = texts.get(section.id) as ListedSection
      return { ...section, hasOwnTitle: title.trim() !== '', reasons: access.reasons, summary: access.open ? summary : null }
    }),
  }
}

async function singleActivity(ctx: PersonContext, course: Course): Promise<string | null> {
  const activityId = course.format === 'single' && (course.format_options as FormatOptions | null)?.activity_id
  if (!activityId) return null
  const activity = await ctx.db
    .selectFrom('activities')
    .selectAll()
    .where('id', '=', activityId)
    .where('course_id', '=', course.id)
    .where('deleted_at', 'is', null)
    .executeTakeFirst()
  return activity && isYes(await rights.view(ctx, activity)) ? `/activities/${activity.id}` : null
}

/** For whoever changes the page: what can be added and what can come back. */
export async function editingTools(ctx: PersonContext, course: Course) {
  const [types, starred, zone, sections, activities] = await Promise.all([
    offeredTypes(ctx),
    preferences.get<string[]>(ctx, ctx.user.id, starredTypes, []),
    time.zoneOf(ctx),
    ctx.db
      .selectFrom('sections')
      .where('course_id', '=', course.id)
      .where('parent_activity_id', 'is', null)
      .where('deleted_at', 'is not', null)
      .select(['id', 'title', 'position', 'parent_activity_id'])
      .orderBy('id')
      .execute(),
    ctx.db.selectFrom('activities').where('course_id', '=', course.id).where('deleted_at', 'is not', null).select(['id', 'title', 'type']).orderBy('id').execute(),
  ])
  return {
    offered: types.map(({ key, label, description, icon, category }) => ({ key, label, description, icon, category })).sort((one, other) => one.label.localeCompare(other.label)),
    starred,
    deleted: [
      ...sections.map((section) => ({ kind: 'section' as const, id: section.id, title: sectionTitle(section, course, zone), label: 'Section' })),
      ...activities.map(({ id, title, type }) => ({ kind: 'activity' as const, id, title, label: activityTypeOf({ type }).label })),
    ],
  }
}
export const starredTypes = 'chooser.starred'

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
