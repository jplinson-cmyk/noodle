import { sql } from 'kysely'
import type { CompletionCriteria, CompletionRule } from '../../shared/course.ts'
import { round } from '../../shared/grades.ts'
import { type CourseRow, findCourse } from '../rights/facts.ts'
import { switchedRole } from '../rights/roles.ts'
import { type Activity, activityTypeOf } from './activities.ts'
import { audit } from './audit.ts'
import { forget as forgetRules, rulesOf } from './availability.ts'
import { reviewBadges } from './badges.ts'
import { type Context, inTransaction, type PersonContext } from './context.ts'
import { enqueue } from './jobs.ts'
import { emit } from './module.ts'
import { releasedMarks } from './released-marks.ts'
import { settings } from './settings.ts'
import { isCurrent, oneOf, standings, visibleToStudents } from './standing.ts'
import { time } from './time.ts'

/** The only writer of activity_completions, and of completed_at and self_completed_at of an enrolment. */

type TrackedActivity = Pick<Activity, 'id' | 'course_id' | 'completion_rule'>

/** Both the site and the course have to have it on. */
export const tracksCompletion = async (ctx: Context, course: Pick<CourseRow, 'completion_enabled'>): Promise<boolean> =>
  course.completion_enabled && (await settings.get(ctx, 'completion_enabled'))

/** What somebody did. Ignored unless it is what the activity asks for and they are a student here. */
export async function record(ctx: Context, activity: TrackedActivity, who: number | number[], fact: Exclude<CompletionRule, 'none'>): Promise<void> {
  const course = activity.completion_rule === fact ? await findCourse(ctx, activity.course_id) : undefined
  if (!course || !(await tracksCompletion(ctx, course))) return

  const people = [who].flat()
  const [standing, trying] = await Promise.all([standings(ctx, [course.id], people), switchedRole(ctx, course)])
  // A teacher trying out a role leaves no progress behind.
  const students = people.filter((id) => standing(course.id, id).learns && !(trying !== null && id === ctx.user?.id))
  if (students.length === 0) return

  await inTransaction(ctx, async (ctx) => {
    const done = await ctx.db
      .insertInto('activity_completions')
      .values(students.map((user_id) => ({ activity_id: activity.id, user_id, completed_at: new Date() })))
      .onConflict((conflict) => conflict.columns(['activity_id', 'user_id']).doNothing())
      .returning('user_id')
      .execute()
    if (done.length === 0) return
    const userIds = done.map((row) => row.user_id)
    forgetRules(ctx)
    await evaluate(ctx, course.id, userIds)
    await reviewBadges(ctx, { courseId: course.id, userIds })
    await emit(ctx, 'activity.completed', { activity, userIds })
  })
}

/** Somebody opens an activity: for the log, for the rule "View the activity", and for recheck(). Ask activity.view first. */
export async function viewed(ctx: PersonContext, activity: TrackedActivity): Promise<void> {
  await record(ctx, activity, ctx.user.id, 'viewed')
  await audit(ctx, 'activity.viewed', { subject: ['activity', activity.id], courseId: activity.course_id })
}

/** What staff set by hand stays until staff take it back. */
export async function forget(ctx: Context, activity: Pick<Activity, 'id' | 'course_id'>, who: number | number[]): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const undone = await ctx.db
      .deleteFrom('activity_completions')
      .where('activity_id', '=', activity.id)
      .where('user_id', '=', oneOf([who].flat()))
      .where('set_by', 'is', null)
      .returning('user_id')
      .execute()
    if (undone.length === 0) return
    forgetRules(ctx)
    await evaluate(
      ctx,
      activity.course_id,
      undone.map((row) => row.user_id),
    )
  })
}

/** Staff can say someone is done, or not done, whatever the activity asks for. */
export async function setByStaff(ctx: Context, activity: TrackedActivity, userId: number, done: boolean): Promise<void> {
  if (activity.completion_rule === 'none') return
  const rule = activity.completion_rule as Exclude<CompletionRule, 'none'>
  await inTransaction(ctx, async (ctx) => {
    if (done) await record(ctx, activity, userId, rule)
    await ctx.db
      .updateTable('activity_completions')
      .set({ set_by: done ? (ctx.user?.id ?? null) : null })
      .where('activity_id', '=', activity.id)
      .where('user_id', '=', userId)
      .execute()
    if (!done) await forget(ctx, activity, userId)
    await audit(ctx, 'completion.changed', { subject: ['activity', activity.id], courseId: activity.course_id, data: { student_id: userId, done } })
  })
}

/** Who finished an activity that asks for a mark. Only a mark the student can see counts, so this never gives a hidden one away. */
async function finishedByMark(ctx: Context, activityId: number, rule: string, userIds?: number[]): Promise<{ all: number[]; done: number[] }> {
  let query = ctx.db
    .selectFrom('grades')
    .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
    .select(['grades.user_id', 'grades.points', 'grades.is_hidden', 'grade_items.is_visible', 'grade_items.pass_points'])
    .where('grade_items.activity_id', '=', activityId)
    .where('grade_items.deleted_at', 'is', null)
  if (userIds) query = query.where('grades.user_id', '=', oneOf(userIds))
  const rows = await query.execute()
  const done = rows.filter((row) => row.is_visible && !row.is_hidden && row.points !== null && (rule === 'graded' || (row.pass_points !== null && row.points >= row.pass_points)))
  return { all: userIds ?? rows.map((row) => row.user_id), done: done.map((row) => row.user_id) }
}

/**
 * For the gradebook, inside its transaction, after marks of these people change, or for everyone after an item is
 * released, hidden, weighted otherwise or deleted: "receive a grade", "receive a passing grade" and the course total.
 */
export async function gradesChanged(ctx: Context, itemId: number, userIds?: number[]): Promise<void> {
  forgetRules(ctx)
  const item = await ctx.db.selectFrom('grade_items').select(['course_id', 'activity_id']).where('id', '=', itemId).executeTakeFirst()
  if (!item) return
  const activity =
    item.activity_id === null
      ? undefined
      : await ctx.db
          .selectFrom('activities')
          .select(['id', 'course_id', 'completion_rule'])
          .where('id', '=', item.activity_id)
          .where('deleted_at', 'is', null)
          .where('completion_rule', 'in', ['graded', 'passed'])
          .executeTakeFirst()

  if (activity) {
    const { all, done } = await finishedByMark(ctx, activity.id, activity.completion_rule, userIds)
    const finished = new Set(done)
    await record(ctx, activity, done, activity.completion_rule as 'graded' | 'passed')
    await forget(
      ctx,
      activity,
      all.filter((id) => !finished.has(id)),
    )
  }

  const course = await findCourse(ctx, item.course_id)
  if ((criteriaOf(course)?.grade ?? null) === null) return
  await (userIds ? evaluate(ctx, item.course_id, userIds) : evaluateLater(ctx, item.course_id))
}

/**
 * After the completion rule changes: what people already did is measured against the new rule. Only a tick made under
 * the manual rule is a tick, so becoming manual starts everyone again. What staff set by hand stays.
 */
export async function recheck(ctx: Context, activity: Activity): Promise<void> {
  const type = activityTypeOf(activity)
  // Without its add-on nobody can tell who did the work, and completions would be deleted that were right.
  if (type.missing) return

  const rule = activity.completion_rule as CompletionRule
  let still: number[] = []
  if (rule === 'viewed') {
    const views = await ctx.db
      .selectFrom('audit_events')
      .select('user_id')
      .distinct()
      .where('name', '=', 'activity.viewed')
      .where('subject_type', '=', 'activity')
      .where('subject_id', '=', activity.id)
      .execute()
    // Page views are not kept for ever, but whoever handed something in has seen the activity.
    still = [...views.flatMap((row) => row.user_id ?? []), ...(await type.submitters(ctx, activity))]
  } else if (rule === 'submitted') still = await type.submitters(ctx, activity)
  else if (rule === 'graded' || rule === 'passed') still = (await finishedByMark(ctx, activity.id, rule)).done

  await inTransaction(ctx, async (ctx) => {
    await ctx.db
      .deleteFrom('activity_completions')
      .where('activity_id', '=', activity.id)
      .where('set_by', 'is', null)
      .where(({ not, eb }) => not(eb('user_id', '=', oneOf(still))))
      .execute()
    forgetRules(ctx)
    if (rule !== 'none') await record(ctx, activity, [...new Set(still)], rule)
    // Whoever lost it may not have finished the course any more.
    await evaluateLater(ctx, activity.course_id)
  })
}

/** How far one person is, by course id. Without what "Restrict access" keeps from them. */
export async function progress(ctx: Context, courseIds: number[], userId: number): Promise<Map<number, { completed: number; tracked: number }>> {
  const counts = new Map(courseIds.map((id) => [id, { completed: 0, tracked: 0 }]))
  if (!(await settings.get(ctx, 'completion_enabled'))) return counts
  const [activities, rules] = await Promise.all([
    ctx.db
      .selectFrom('activities')
      .innerJoin('courses', 'courses.id', 'activities.course_id')
      .leftJoin('activity_completions as done', (join) => join.onRef('done.activity_id', '=', 'activities.id').on('done.user_id', '=', userId))
      .select(['activities.id', 'activities.course_id', 'activities.section_id', 'done.id as done'])
      .where('activities.course_id', '=', oneOf(courseIds))
      .where('activities.completion_rule', '!=', 'none')
      .where('courses.completion_enabled', '=', true)
      .where(visibleToStudents())
      .execute(),
    rulesOf(ctx, courseIds, userId),
  ])
  for (const activity of activities) {
    const count = counts.get(activity.course_id)
    if (!count || !rules.check(activity, userId).shown) continue
    count.tracked++
    if (activity.done !== null) count.completed++
  }
  return counts
}

// ---- The whole course

const criteriaOf = (course: Pick<CourseRow, 'completion_criteria'> | undefined) => (course?.completion_criteria ?? null) as CompletionCriteria | null

type Student = { id: number; user_id: number; completed_at: Date | null; self_completed_at: Date | null; completed_activity_ids: number[] | null }
const students = (ctx: Context, courseId: number) =>
  ctx.db
    .selectFrom('enrolments')
    .select(['id', 'user_id', 'completed_at', 'self_completed_at', 'completed_activity_ids'])
    .where('course_id', '=', courseId)
    .where('role', '=', 'student')
    .orderBy('id')

/** Works out who finished the course. Call this after anything that can finish it, or undo it, for these people. */
export async function evaluate(ctx: Context, courseId: number, userIds: number[]): Promise<void> {
  const course = userIds.length > 0 ? await findCourse(ctx, courseId) : undefined
  if (!course || !(await tracksCompletion(ctx, course))) return
  await inTransaction(ctx, async (ctx) => {
    // Locked before the completions are read: of two things finished at the same moment, the second sees both.
    await look(ctx, course, await students(ctx, courseId).where('user_id', '=', oneOf(userIds)).forUpdate().execute())
  })
}

/** The same for everyone, in the background and once however often it is asked. After the conditions or the gradebook change. */
export async function evaluateLater(ctx: Context, courseId: number): Promise<void> {
  await enqueue(ctx, 'courses.check-completion', { courseId }, { once: String(courseId) })
}

export async function evaluateAll(ctx: Context, courseId: number, unfinishedOnly = false): Promise<void> {
  const course = await findCourse(ctx, courseId)
  if (!course || !(await tracksCompletion(ctx, course))) return
  let after: number | undefined = 0
  while (after !== undefined) {
    after = await inTransaction(ctx, async (ctx) => {
      let query = students(ctx, courseId)
        .where(isCurrent())
        .where('id', '>', after as number)
        .limit(200)
      if (unfinishedOnly) query = query.where('completed_at', 'is', null)
      const some = await query.forUpdate().execute()
      await look(ctx, course, some)
      return some.at(-1)?.id
    })
  }
}

/** Every hour: conditions with a date finish a course while nobody does anything. A date that passed never undoes anything. */
export async function evaluateDates(ctx: Context): Promise<void> {
  const courses = await ctx.db
    .selectFrom('courses')
    .select(['id', 'completion_criteria'])
    .where('deleted_at', 'is', null)
    .where('completion_enabled', '=', true)
    .where(sql<string | null>`completion_criteria->>'date'`, 'is not', null)
    .execute()
  for (const course of courses) {
    if (new Date(criteriaOf(course)?.date ?? '') < new Date()) await evaluateAll(ctx, course.id, true)
  }
}

/** Whether this course lets students say themselves that they are done. */
export const allowsSelf = async (ctx: Context, course: Pick<CourseRow, 'completion_enabled' | 'completion_criteria'>): Promise<boolean> =>
  (await tracksCompletion(ctx, course)) && criteriaOf(course)?.self === true

export async function completeSelf(ctx: Context, courseId: number, userId: number): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await ctx.db
      .updateTable('enrolments')
      .set({ self_completed_at: new Date() })
      .where('course_id', '=', courseId)
      .where('user_id', '=', userId)
      .where('role', '=', 'student')
      .where('self_completed_at', 'is', null)
      .execute()
    await evaluate(ctx, courseId, [userId])
  })
}

/** Ids of the activities that count: tracked and visible to students. With `ids` only those of them. */
export async function tracked(ctx: Context, courseId: number, ids: number[] | null = null): Promise<number[]> {
  let query = ctx.db.selectFrom('activities').select('id').where('course_id', '=', courseId).where('completion_rule', '!=', 'none').where(visibleToStudents())
  if (ids) query = query.where('id', '=', oneOf(ids))
  return (await query.execute()).map((row) => row.id)
}

type Part = 'activities' | 'date' | 'grade' | 'self'
export type Conditions = { labels: Partial<Record<Part, string>>; met: Map<number, Partial<Record<Part, boolean>>> }

/** Each condition with whether these people meet it, for the report and the student's own page. */
export const conditions = async (ctx: Context, course: Pick<CourseRow, 'id' | 'completion_criteria'>, userIds: number[]): Promise<Conditions> =>
  conditionsOf(ctx, course, await students(ctx, course.id).where('user_id', '=', oneOf(userIds)).execute())

async function conditionsOf(ctx: Context, course: Pick<CourseRow, 'id' | 'completion_criteria'>, people: Student[]): Promise<Conditions> {
  const criteria = criteriaOf(course) ?? { match: 'all', activities: { match: 'all', ids: null } }
  const userIds = people.map((student) => student.user_id)
  const labels: Conditions['labels'] = {}
  const met: Conditions['met'] = new Map(userIds.map((id) => [id, {}]))
  const meet = (part: Part, label: string, test: (student: Student) => boolean) => {
    labels[part] = label
    for (const student of people) Object.assign(met.get(student.user_id) ?? {}, { [part]: test(student) })
  }

  if (criteria.activities) {
    const { match, ids } = criteria.activities
    const wanted = await tracked(ctx, course.id, ids)
    // When every chosen activity was hidden or lost its tracking, nobody can do this part, so it does not count.
    if (wanted.length > 0 || ids === null) {
      const finished = await finishedOf(ctx, userIds, wanted)
      const label = match === 'any' ? `Any one of ${wanted.length} activities` : wanted.length === 1 ? '1 activity done' : `All ${wanted.length} activities done`
      meet('activities', label, ({ user_id }) => {
        const count = finished.get(user_id)?.size ?? 0
        return count > 0 && (match === 'any' || count === wanted.length)
      })
    }
  }
  if (criteria.date) {
    const date = new Date(criteria.date)
    meet('date', `After ${await time.show(ctx, date)}`, () => date < new Date())
  }
  const wantedPercent = criteria.grade ?? null
  if (wantedPercent !== null) {
    const marks = await releasedMarks(ctx, [course.id], userIds, true)
    meet('grade', `Course total of at least ${wantedPercent}%`, ({ user_id }) => {
      const percent = marks.total(course.id, user_id)
      return percent !== null && round(percent, 2) >= wantedPercent
    })
  }
  if (criteria.self) meet('self', 'Student marked the course complete', (student) => student.self_completed_at !== null)

  return { labels, met }
}

async function finishedOf(ctx: Context, userIds: number[], activityIds: number[]): Promise<Map<number, Set<number>>> {
  const rows = await ctx.db
    .selectFrom('activity_completions')
    .select(['user_id', 'activity_id'])
    .where('user_id', '=', oneOf(userIds))
    .where('activity_id', '=', oneOf(activityIds))
    .execute()
  return new Map([...Map.groupBy(rows, (row) => row.user_id)].map(([id, own]) => [id, new Set(own.map((row) => row.activity_id))]))
}

/** Every tracked activity. Whoever finished before stays finished until one of the activities of that moment is undone. */
async function allDone(ctx: Context, activityIds: number[], people: Student[]): Promise<(student: Student) => boolean> {
  const finished = await finishedOf(
    ctx,
    people.map((student) => student.user_id),
    activityIds,
  )
  return ({ user_id, completed_activity_ids: before }) => {
    const wanted = before === null ? activityIds : activityIds.filter((id) => before.includes(id))
    return wanted.length > 0 && wanted.every((id) => finished.get(user_id)?.has(id))
  }
}

async function look(ctx: Context, course: CourseRow, people: Student[]): Promise<void> {
  const criteria = criteriaOf(course)
  const all = criteria === null ? await tracked(ctx, course.id) : null
  let isDone: (student: Student) => boolean
  if (all) isDone = await allDone(ctx, all, people)
  else {
    const { met } = await conditionsOf(ctx, course, people)
    isDone = ({ user_id }) => {
      const parts = Object.values(met.get(user_id) ?? {})
      return parts.includes(true) && (criteria?.match === 'any' || !parts.includes(false))
    }
  }

  const finished = people.filter((student) => student.completed_at === null && isDone(student))
  const reopened = people.filter((student) => student.completed_at !== null && !isDone(student))
  const write = async (some: Student[], values: { completed_at: Date | null; completed_activity_ids: string | null }) => {
    if (some.length > 0) {
      await ctx.db
        .updateTable('enrolments')
        .set({ ...values, updated_at: new Date() })
        .where('id', '=', oneOf(some.map((student) => student.id)))
        .execute()
    }
  }
  await write(finished, { completed_at: new Date(), completed_activity_ids: all && JSON.stringify(all) })
  await write(reopened, { completed_at: null, completed_activity_ids: null })

  if (finished.length === 0) return
  const userIds = finished.map((student) => student.user_id)
  await reviewBadges(ctx, { courseId: course.id, userIds })
  await emit(ctx, 'enrolment.completed', { courseId: course.id, userIds })
}
