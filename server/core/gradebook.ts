import { type Expression, type Selectable, type SqlBool, sql } from 'kysely'
import { LETTERS, type Letter, makeTree, round, type Shown, type Totals, type Tree, type TreeGrade, type TreeNode, takesPoints, totals, treeRows } from '../../shared/grades.ts'
import type { DB } from '../db/types.ts'
import { isFuture, isPast, me } from '../rights/facts.ts'
import { type Activity, type ActivityType, activityTypeOf, type Course } from './activities.ts'
import { audit } from './audit.ts'
import * as availability from './availability.ts'
import * as completion from './completion.ts'
import { type Context, inTransaction } from './context.ts'
import { fieldErrors, found, missing, refuse } from './errors.ts'
import * as groups from './groups.ts'
import { defineJob } from './jobs.ts'
import { log } from './log.ts'
import { type NoticeType, notify } from './notify.ts'
import { ownDates } from './own-dates.ts'
import { settings } from './settings.ts'
import { isCurrent, oneOf, visibleToStudents } from './standing.ts'

/** The only writer of grade_items, grade_categories and grades. Callers ask for the right first. */

export type GradeItem = Selectable<DB['grade_items']>
export type GradeCategory = Selectable<DB['grade_categories']>
export type Grade = Selectable<DB['grades']>
/** An item with its activity and, when it uses a scale, the words of that scale. */
export type Item = GradeItem & { activity: Activity | null; words: string[] | null }
/** Something to hide, lock or move. A row of treeRows() fits. */
export type Thing = TreeNode<Item, GradeCategory> | { kind: 'grade'; node: Grade }
export type GradeTree = Tree<Item, GradeCategory>

/** Its own title when set (always, for an item without an activity), otherwise the title of the activity. */
export const itemTitle = (item: Pick<Item, 'title' | 'activity'>): string => item.title ?? item.activity?.title ?? ''

export const isLocked = (item: Pick<GradeItem, 'locked' | 'lock_after'>): boolean => item.locked || isPast(item.lock_after)

/** Works the marks of an activity out again from the work itself: after a new maximum for everyone, or for one person after a typed mark is cleared. */
export type Rescore = NonNullable<ActivityType['rescore']>
const rescoreOf = (activity: Activity | null): Rescore | undefined => (activity ? activityTypeOf(activity).rescore : undefined)

/* Reading */

const itemRows = (ctx: Context) =>
  ctx.db
    .selectFrom('grade_items')
    .leftJoin('activities', 'activities.id', 'grade_items.activity_id')
    .leftJoin('scales', 'scales.id', 'grade_items.scale_id')
    .selectAll('grade_items')
    .select('scales.words')
    .where('grade_items.deleted_at', 'is', null)

/** Items in order, without those that were taken out or whose activity was deleted. */
async function readItems(ctx: Context, where: Expression<SqlBool>): Promise<Item[]> {
  const rows = await itemRows(ctx)
    .where(sql<SqlBool>`(grade_items.activity_id is null or (activities.id is not null and activities.deleted_at is null))`)
    .where(where)
    .orderBy('grade_items.position')
    .orderBy('grade_items.id')
    .execute()
  const ids = rows.flatMap((row) => row.activity_id ?? [])
  const activities = ids.length === 0 ? [] : await ctx.db.selectFrom('activities').selectAll().where('id', '=', oneOf(ids)).execute()
  const byId = new Map(activities.map((activity) => [activity.id, activity]))

  return rows.map((row) => ({ ...row, words: row.words as string[] | null, activity: row.activity_id === null ? null : (byId.get(row.activity_id) ?? null) }))
}

/** The items of these courses in order, without those whose activity was deleted. */
export const items = (ctx: Context, courseIds: number[]): Promise<Item[]> => readItems(ctx, sql`grade_items.course_id = ${oneOf(courseIds)}`)

/** 404 when it is not there, its activity is deleted, or it belongs to another course. */
export async function findItem(ctx: Context, id: number, courseId?: number): Promise<Item> {
  const [item] = await readItems(ctx, sql`grade_items.id = ${id}`)
  return item && (courseId === undefined || item.course_id === courseId) ? item : missing()
}

/** The column of an activity, made on first use. Assignment marks wait for "Release marks"; everything else is released from the start. */
export async function itemFor(ctx: Context, activity: Activity): Promise<Item> {
  const read = () => itemRows(ctx).where('grade_items.activity_id', '=', activity.id).executeTakeFirst()
  let row = await read()

  if (!row) {
    const now = new Date()
    await ctx.db
      .insertInto('grade_items')
      .values({
        course_id: activity.course_id,
        activity_id: activity.id,
        max_points: 100,
        position: await nextPosition(ctx, activity.course_id),
        is_visible: activity.type !== 'assignment' || !(await settings.get(ctx, 'grades_hide_until_release')),
        created_at: now,
        updated_at: now,
      })
      .onConflict((conflict) => conflict.column('activity_id').doNothing())
      .execute()
    row = found(await read())
  }

  return { ...row, words: row.words as string[] | null, activity }
}

const categoriesOf = (ctx: Context, courseIds: number[]): Promise<GradeCategory[]> =>
  ctx.db.selectFrom('grade_categories').selectAll().where('course_id', '=', oneOf(courseIds)).execute()

/** The categories and items of a course as they add up. For totals(), treeRows() and categoryOptions() of shared/grades.ts. */
export async function tree(ctx: Context, courseId: number): Promise<GradeTree> {
  return makeTree(await categoriesOf(ctx, [courseId]), await items(ctx, [courseId]))
}

/** 404 when it belongs to another course. The course total is in tree(). */
export async function findCategory(ctx: Context, id: number, courseId: number): Promise<GradeCategory> {
  return found(await ctx.db.selectFrom('grade_categories').selectAll().where('id', '=', id).where('course_id', '=', courseId).executeTakeFirst())
}

/* The settings of items */

/** Columns of grade_items. The form checks each value; what depends on another value or on the marks is checked here. */
export type ItemData = Partial<Omit<GradeItem, 'id' | 'course_id' | 'activity_id' | 'position' | 'created_at' | 'updated_at' | 'deleted_at'>>
type ItemValues = Required<ItemData>

const freshItem: ItemValues = {
  title: null,
  info: null,
  id_number: null,
  type: 'value',
  min_points: 0,
  max_points: 100,
  pass_points: null,
  weight: null,
  extra_credit: false,
  category_id: null,
  scale_id: null,
  is_visible: true,
  hidden_until: null,
  locked: false,
  lock_after: null,
  display: null,
  decimals: null,
}
const itemColumns = Object.keys(freshItem) as (keyof ItemValues)[]

export async function addManualItem(ctx: Context, courseId: number, data: ItemData): Promise<Item> {
  return inTransaction(ctx, async (ctx) => {
    const now = new Date()
    const values = await checked(ctx, courseId, freshItem, data)
    const { id } = await ctx.db
      .insertInto('grade_items')
      .values({ ...values, course_id: courseId, position: await nextPosition(ctx, courseId), created_at: now, updated_at: now })
      .returning('id')
      .executeTakeFirstOrThrow()
    await audit(ctx, 'grade.changed', { subject: ['grade_item', id], courseId, data: { created: values.title } })
    await arrange(ctx, courseId)
    return findItem(ctx, id)
  })
}

/** Changes any setting of an item, with everything that follows from it: marks the activity works out, completion, notices and the order. */
export async function updateItem(ctx: Context, { id }: Pick<GradeItem, 'id'>, data: ItemData): Promise<Item> {
  return inTransaction(ctx, async (ctx) => {
    await ctx.db.selectFrom('grade_items').select('id').where('id', '=', id).forUpdate().execute()
    const item = await findItem(ctx, id)
    const courseId = item.course_id
    const values = await checked(ctx, courseId, item, data)
    const changed = changes(itemColumns, item, values)
    const has = (...columns: (keyof ItemValues)[]) => columns.some((column) => column in changed)
    if (Object.keys(changed).length === 0) return item

    if (values.pass_points !== null && values.pass_points > values.max_points) fieldErrors({ pass_points: 'The pass mark cannot be more than the maximum.' })

    const rescore = rescoreOf(item.activity)
    const given = await ctx.db
      .selectFrom('grades')
      // Marks the activity works out are scaled to the new maximum below, so only typed marks limit it.
      .select([sql<number | null>`max(points) filter (where ${rescore === undefined} or graded_by is not null)`.as('highest'), sql<number | null>`min(points)`.as('lowest')])
      .where('grade_item_id', '=', id)
      .executeTakeFirstOrThrow()

    if (given.highest !== null && values.max_points < given.highest) {
      fieldErrors({ max_points: `A mark of ${given.highest} has already been given, so the maximum cannot be lower than that.` })
    }
    if (has('type', 'scale_id') && given.lowest !== null) fieldErrors({ type: 'Marks have already been given, so the grade type and scale cannot change.' })
    if (has('min_points') && given.lowest !== null && given.lowest < values.min_points) fieldErrors({ min_points: 'A lower mark has already been given.' })

    await ctx.db
      .updateTable('grade_items')
      .set({ ...changed, updated_at: new Date() })
      .where('id', '=', id)
      .execute()
    await audit(ctx, 'grade.changed', { subject: ['grade_item', id], courseId, data: { old: only(item, changed), new: changed } })
    const next = await findItem(ctx, id)

    if (has('max_points') && next.activity) await rescore?.(ctx, next.activity)

    if (isLocked(item) && !isLocked(next)) {
      const waiting = await ctx.db.selectFrom('grades').selectAll().where('grade_item_id', '=', id).where('locked', '=', false).orderBy('id').execute()
      for (const grade of waiting) await catchUp(ctx, next, grade)
    }

    if (has('pass_points', 'is_visible')) await marksChanged(ctx, id)
    if (has('is_visible', 'type', 'max_points', 'weight', 'extra_credit', 'category_id')) await totalsChanged(ctx, courseId)

    if (has('is_visible') && next.is_visible) {
      await openAbove(ctx, next.category_id)
      const marked = await ctx.db.selectFrom('grades').select('user_id').where('grade_item_id', '=', id).where('points', 'is not', null).where('is_hidden', '=', false).execute()
      await tellMarked(
        ctx,
        next,
        marked.map((grade) => grade.user_id),
      )
    }

    if (has('category_id')) await arrange(ctx, courseId)
    return next
  })
}

/** Takes an item out of the gradebook. Its grades are kept. */
export async function deleteItem(ctx: Context, item: Pick<GradeItem, 'id' | 'course_id' | 'title'>): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    const now = new Date()
    await ctx.db.updateTable('grade_items').set({ deleted_at: now, updated_at: now }).where('id', '=', item.id).execute()
    await audit(ctx, 'grade.changed', { subject: ['grade_item', item.id], courseId: item.course_id, data: { deleted: item.title } })
    await totalsChanged(ctx, item.course_id)
  })
}

/** Back with its old grades. */
export async function restoreItem(ctx: Context, item: Pick<GradeItem, 'id' | 'course_id' | 'title'>): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await ctx.db.updateTable('grade_items').set({ deleted_at: null, updated_at: new Date() }).where('id', '=', item.id).execute()
    await audit(ctx, 'grade.changed', { subject: ['grade_item', item.id], courseId: item.course_id, data: { restored: item.title } })
    await totalsChanged(ctx, item.course_id)
  })
}

/** The settings that depend on each other, put right before saving. */
async function checked(ctx: Context, courseId: number, item: ItemValues, data: ItemData): Promise<ItemValues> {
  const next: ItemValues = { ...pick(item, itemColumns), ...pick(defined(data), itemColumns) }
  roundPoints(next)

  if (next.type !== 'value') next.min_points = 0
  else if (next.min_points !== 0 && next.min_points >= next.max_points) fieldErrors({ min_points: 'The minimum must be lower than the maximum.' })

  if (next.type === 'scale') {
    const scale = (await scalesFor(ctx, courseId)).find((one) => one.id === next.scale_id)
    if (!scale) return fieldErrors({ scale_id: 'Choose a scale.' })
    next.max_points = scale.words.length
  } else {
    next.scale_id = null
  }

  settleHiding(item, next)

  if (next.category_id !== null && next.category_id !== item.category_id) {
    const into = (await categoriesOf(ctx, [courseId])).find((one) => one.id === next.category_id)
    if (!into) return fieldErrors({ category_id: 'Choose a category of this course.' })
    next.category_id = into.parent_id === null ? null : into.id
    inherit(next, into)
  }

  return next
}

/** What the database would do to these numbers, so that nothing looks changed that is not. */
function roundPoints(node: { min_points: number; max_points: number; pass_points: number | null; weight: number | null }): void {
  node.min_points = round(node.min_points, 2)
  node.max_points = round(node.max_points, 2)
  node.pass_points = node.pass_points === null ? null : round(node.pass_points, 2)
  node.weight = node.weight === null ? null : round(node.weight, 2)
}

/* Marks */

/** 'activity' is the activity's own mark. 'gradebook' and 'import' override it, and the activity cannot change it until the override is cleared. 'bulk' fills an empty cell, and any later mark replaces it. */
export type Source = 'activity' | 'gradebook' | 'import' | 'bulk'

export type Marking = {
  /** Null leaves the feedback as it is; an empty text clears it. */
  feedback?: string | null
  /** The person who typed the mark. None means it is automatic, and then it never replaces a mark a person typed on purpose. */
  markerId?: number | null
  source?: Source
}

/**
 * Every mark is written here. A person clearing the mark brings the activity's own mark back, if there is one. The same
 * points again from the gradebook is only new feedback, so who gave the mark and the override stay.
 */
export async function record(ctx: Context, item: Item, studentId: number, points: number | null, marking: Marking = {}): Promise<Grade> {
  const { feedback = null, markerId = null, source = 'activity' } = marking
  if (markerId === studentId) refuse('You cannot mark your own work.')
  checkPoints(item, points)

  return inTransaction(ctx, async (ctx) => {
    const assignment = item.activity?.type === 'assignment' ? item.activity : null
    // The work before the grade, as when it is marked from the work itself. The other order can deadlock.
    if (markerId !== null && assignment) await holdWork(ctx, [assignment.id], studentId)

    const grade = await row(ctx, item.id, studentId)
    const locked = grade.locked || isLocked(item)
    const own = points === null ? null : round(points, 2)

    if (markerId === null && (locked || grade.overridden || (grade.graded_by !== null && !grade.is_filler))) {
      // Kept for when the override or the lock is removed. Not an edit, so the date stays.
      await ctx.db.updateTable('grades').set({ activity_points: own }).where('id', '=', grade.id).execute()
      return { ...grade, activity_points: own }
    }

    // Somebody gave a mark after the empty cells were looked up.
    if (source === 'bulk' && grade.points !== null) return grade
    if (locked) fieldErrors({ points: 'This grade is locked. Unlock it in the gradebook first.' })
    if (source === 'activity' && grade.overridden) fieldErrors({ points: 'This grade was changed in the gradebook. Clear it there to mark it here.' })

    const restored = own === null && grade.overridden && grade.activity_points !== null
    const given = restored ? Math.min(grade.activity_points as number, item.max_points) : own
    let next: Grade = { ...grade, feedback: feedback === null ? grade.feedback : feedback.trim() || null }

    if (source === 'activity' || restored || given !== grade.points) {
      next.points = given
      next.graded_by = given === null || (restored && !assignment) ? null : markerId
      next.is_filler = source === 'bulk' && given !== null
      next.overridden = (source === 'gradebook' || source === 'import') && item.activity_id !== null && given !== null && !restored
    }
    if (source === 'activity') next.activity_points = next.points

    const changed = changes(['points', 'feedback', 'graded_by', 'is_filler', 'overridden', 'activity_points'], grade, next)
    if (Object.keys(changed).length > 0) {
      next = await saveGrade(ctx, grade.id, changed)
      await audit(ctx, 'grade.changed', {
        subject: ['grade', grade.id],
        courseId: item.course_id,
        data: {
          student_id: studentId,
          source,
          old: pick(grade, ['points', 'graded_by']),
          new: pick(next, ['points', 'graded_by']),
          // The log is kept for good, so it says that the feedback changed and never what it says.
          ...('feedback' in changed ? { feedback_changed: true } : {}),
        },
      })
      await marksChanged(ctx, item.id, [studentId])

      const news = 'points' in changed || 'feedback' in changed || 'is_filler' in changed
      if (news && given !== null && item.is_visible && !next.is_hidden) await tellMarked(ctx, item, [studentId])
    }

    const rescore = rescoreOf(item.activity)
    if (markerId !== null && next.points === null && item.activity && rescore) {
      await rescore(ctx, item.activity, studentId)
      next = await row(ctx, item.id, studentId)
    }

    // Work marked from the gradebook must leave the "Needs marking" list too. A zero given in bulk is not a mark for it.
    if (markerId !== null && given !== null && !next.is_filler && assignment) {
      await ctx.db
        .updateTable('submissions')
        .set({ status: 'marked', updated_at: new Date() })
        .where('activity_id', '=', assignment.id)
        .where('user_id', '=', studentId)
        .where('group_id', 'is', null)
        .where('status', '=', 'submitted')
        .execute()
    }

    return next
  })
}

/**
 * The reader gives 0 to every student they see here who has no mark, or only to some of them. Answers how many were given one.
 *
 * @param among for .where() on 'users'; without it studentsWhere() of the whole course
 */
export async function fillZeros(ctx: Context, item: Item, course: Course, among?: Expression<SqlBool>): Promise<number> {
  return inTransaction(ctx, async (ctx) => {
    await hold(ctx, [item.id])
    const empty = await ctx.db
      .selectFrom('users')
      .select('id')
      .where(among ?? (await studentsWhere(ctx, course, 'users.id')))
      .where(item.activity ? await groups.limit(ctx, item.activity, 'users.id') : sql<SqlBool>`true`)
      .where('id', '!=', me(ctx))
      .where(sql<SqlBool>`not exists (select from grades where grades.user_id = users.id and grades.grade_item_id = ${item.id} and (grades.points is not null or grades.locked))`)
      .orderBy('id')
      .execute()

    for (const { id } of empty) await record(ctx, item, id, Math.max(0, item.min_points), { markerId: me(ctx), source: 'bulk' })
    return empty.length
  })
}

/** A date to come hides the grade until then. */
export type Flags = { is_hidden?: boolean; hidden_until?: Date | null; locked?: boolean; excluded?: boolean }

/** Hide or show, lock or unlock, leave out or count one student's grade. */
export async function flag(ctx: Context, item: Item, studentId: number, flags: Flags): Promise<Grade> {
  return inTransaction(ctx, async (ctx) => {
    const grade = await row(ctx, item.id, studentId)
    const next = { ...grade, ...defined(flags) }
    if (next.hidden_until !== null && !same(next.hidden_until, grade.hidden_until)) next.is_hidden = isFuture(next.hidden_until)
    if (!next.is_hidden) next.hidden_until = null

    const changed = changes(['is_hidden', 'hidden_until', 'locked', 'excluded'], grade, next)
    if (Object.keys(changed).length === 0) return grade

    const saved = await saveGrade(ctx, grade.id, changed)
    await audit(ctx, 'grade.changed', {
      subject: ['grade', grade.id],
      courseId: item.course_id,
      data: { student_id: studentId, source: 'gradebook', old: only(grade, changed), new: changed },
    })
    if ('locked' in changed && !saved.locked && !isLocked(item)) await catchUp(ctx, item, saved)
    await marksChanged(ctx, item.id, [studentId])
    if ('is_hidden' in changed && !saved.is_hidden && item.is_visible && saved.points !== null) await tellMarked(ctx, item, [studentId])

    return row(ctx, item.id, studentId)
  })
}

/** The same mark again, for newer work: only the date of the mark changes. */
export const touch = (ctx: Context, grade: Pick<Grade, 'id'>): Promise<Grade> => saveGrade(ctx, grade.id, {})

const saveGrade = (ctx: Context, id: number, changed: Partial<Grade>): Promise<Grade> =>
  ctx.db
    .updateTable('grades')
    .set({ ...changed, updated_at: new Date() })
    .where('id', '=', id)
    .returningAll()
    .executeTakeFirstOrThrow()

/** Nobody can change a locked grade, not even its activity. Locking a category locks what is inside, now and later. */
export async function lock(ctx: Context, what: Thing, on = true): Promise<void> {
  if (what.kind === 'grade') await flag(ctx, await findItem(ctx, what.node.grade_item_id), what.node.user_id, { locked: on })
  else if (what.kind === 'item') await updateItem(ctx, what.node, on ? { locked: true } : { locked: false, lock_after: null })
  else await cover(ctx, what.node, { locked: on })
}

/** Hidden grades never reach the student. Hiding a category hides what is inside, now and later. */
export async function hide(ctx: Context, what: Thing, on = true): Promise<void> {
  if (what.kind === 'grade') await flag(ctx, await findItem(ctx, what.node.grade_item_id), what.node.user_id, { is_hidden: on, hidden_until: null })
  else if (what.kind === 'item') await updateItem(ctx, what.node, { is_visible: !on, hidden_until: null })
  else await cover(ctx, what.node, { is_visible: !on, hidden_until: null })
}

/** Shows the marks whose "hidden until" time has come. Runs every minute. */
export async function releaseDue(ctx: Context): Promise<void> {
  const now = new Date()
  const courseExists = sql<SqlBool>`exists (select from courses where courses.id = grade_items.course_id and courses.deleted_at is null)`
  const due = await readItems(ctx, sql`not grade_items.is_visible and grade_items.hidden_until <= ${now} and ${courseExists}`)
  await each(ctx, due, (ctx, node) => hide(ctx, { kind: 'item', node }, false))

  // Only the category itself: the items inside have dates of their own, and some may stay hidden.
  const categories = await ctx.db.selectFrom('grade_categories').selectAll().where('is_visible', '=', false).where('hidden_until', '<=', now).execute()
  await each(ctx, categories, (ctx, category) => saveCategoryRow(ctx, category, { is_visible: true, hidden_until: null }))

  const grades = await ctx.db.selectFrom('grades').selectAll().where('is_hidden', '=', true).where('hidden_until', '<=', now).orderBy('id').execute()
  const known = new Map((await readItems(ctx, sql`grade_items.id = ${oneOf(grades.map((grade) => grade.grade_item_id))} and ${courseExists}`)).map((item) => [item.id, item]))
  await each(ctx, grades, async (ctx, grade) => {
    const item = known.get(grade.grade_item_id)
    if (item) await flag(ctx, item, grade.user_id, { is_hidden: false, hidden_until: null })
  })
}

/** One that fails must not keep all the others hidden. */
async function each<One extends { id: number }>(ctx: Context, due: One[], release: (ctx: Context, one: One) => Promise<unknown>): Promise<void> {
  for (const one of due) {
    try {
      await inTransaction(ctx, (ctx) => release(ctx, one))
    } catch (error) {
      log.error('Something hidden until now could not be shown.', { error, id: one.id })
    }
  }
}

/** For the module gradebook. */
export const gradeJobs = [defineJob({ name: 'grades-release-due', every: '* * * * *', run: releaseDue })]

/** Call it first in a transaction that writes the marks of several people. Two of those at once would wait for each other's marks. */
export async function hold(ctx: Context, itemIds: number[]): Promise<void> {
  const activities = await ctx.db.selectFrom('grade_items').select('activity_id').where('id', '=', oneOf(itemIds)).execute()
  // Handed in work first, because marking locks it before the grade.
  await holdWork(
    ctx,
    activities.flatMap((item) => item.activity_id ?? []),
  )
  await ctx.db.selectFrom('grade_items').select('id').where('id', '=', oneOf(itemIds)).orderBy('id').forUpdate().execute()
}

async function holdWork(ctx: Context, activityIds: number[], userId?: number): Promise<void> {
  const work = ctx.db.selectFrom('submissions').select('id').where('activity_id', '=', oneOf(activityIds)).orderBy('id').forUpdate()
  await (userId === undefined ? work : work.where('user_id', '=', userId)).execute()
}

/** The student's mark, locked. A mark made from several attempts must lock it before it reads them, or two at once each miss the other. */
export async function row(ctx: Context, itemId: number, userId: number): Promise<Grade> {
  const read = () => ctx.db.selectFrom('grades').selectAll().where('grade_item_id', '=', itemId).where('user_id', '=', userId).forUpdate().executeTakeFirst()
  const known = await read()
  if (known) return known

  const now = new Date()
  await ctx.db
    .insertInto('grades')
    .values({ grade_item_id: itemId, user_id: userId, created_at: now, updated_at: now })
    .onConflict((conflict) => conflict.columns(['grade_item_id', 'user_id']).doNothing())
    .execute()
  return found(await read())
}

/** After unlocking: an automatic mark that changed in the meantime comes through. */
async function catchUp(ctx: Context, item: Item, grade: Grade): Promise<void> {
  if (!grade.overridden && grade.graded_by === null && grade.activity_points !== null) {
    await record(ctx, item, grade.user_id, Math.min(grade.activity_points, item.max_points))
  }
}

function checkPoints(item: Item, points: number | null): void {
  if (points === null) return
  if (!takesPoints(item)) fieldErrors({ points: 'This item takes feedback only.' })
  if (item.type === 'scale' && !(points >= 1 && Number.isInteger(points))) fieldErrors({ points: 'Choose a word from the scale.' })
  if (!(points >= item.min_points && points <= item.max_points)) fieldErrors({ points: `Enter a mark from ${item.min_points} to ${item.max_points}.` })
}

/** Whoever waits for a mark: "receive a grade" and "pass", "Restrict access", and courses that ask for a total. */
async function marksChanged(ctx: Context, itemId: number, userIds?: number[]): Promise<void> {
  availability.forget(ctx)
  await completion.gradesChanged(ctx, itemId, userIds)
}

/** A course that asks for a course total may be finished now, or not any more. */
async function totalsChanged(ctx: Context, courseId: number): Promise<void> {
  availability.forget(ctx)
  const course = await ctx.db.selectFrom('courses').select('completion_criteria').where('id', '=', courseId).executeTakeFirst()
  if ((course?.completion_criteria as { grade?: number | null } | null | undefined)?.grade != null) await completion.evaluateLater(ctx, courseId)
}

/* The notice that a mark is ready */

/** Says that a mark is ready, never what it is. */
async function tellMarked(ctx: Context, item: Item, userIds: number[]): Promise<void> {
  if (userIds.length === 0) return
  const course = await ctx.db.selectFrom('courses').select(['title', 'show_grades']).where('id', '=', item.course_id).executeTakeFirstOrThrow()
  const title = `Your mark for "${itemTitle(item)}" is ready`
  // Without a gradebook for students the link goes to the activity, or else the course.
  const otherwise = item.activity_id === null ? `/courses/${item.course_id}` : `/activities/${item.activity_id}`

  await notify(ctx, userIds, {
    type: 'grade.released',
    title,
    body: course.title,
    url: course.show_grades ? `/courses/${item.course_id}/my-grades` : otherwise,
    courseId: item.course_id,
    mail: { lines: [title, `Course: ${course.title}`], button: 'See my grades' },
    data: { itemId: item.id },
  })
}

/** For the module gradebook. */
export const gradeReleased: NoticeType = {
  key: 'grade.released',
  group: 'Grades',
  label: 'Marks that are ready',

  /** A mark hidden again and a person who left count too. A 0 given in bulk only stands for "nothing marked yet", so that is no news. */
  async still(ctx, userIds, data) {
    const [item] = await readItems(ctx, sql`grade_items.id = ${Number(data.itemId)}`)
    if (!item?.is_visible) return []

    const { activity } = item
    if (activity?.type === 'assignment') {
      const own = await ctx.db.selectFrom('assignments').select('notify_students').where('activity_id', '=', activity.id).executeTakeFirst()
      if (own && !own.notify_students) return []
    }

    const students = await ctx.db
      .selectFrom('enrolments')
      .innerJoin('courses', 'courses.id', 'enrolments.course_id')
      .select('enrolments.user_id')
      .where('courses.id', '=', item.course_id)
      .where('courses.is_published', '=', true)
      .where('courses.deleted_at', 'is', null)
      .where('enrolments.user_id', '=', oneOf(userIds))
      .where('enrolments.role', '=', 'student')
      .where(isCurrent())
      .where(
        sql<SqlBool>`exists (select from grades where grades.user_id = enrolments.user_id and grades.grade_item_id = ${item.id}
          and not grades.is_hidden and not (grades.is_filler and coalesce(grades.points, 0) = 0))`,
      )
      .execute()
    const ids = students.map((student) => student.user_id)
    if (!activity || ids.length === 0) return ids

    const rules = await availability.rulesFor(ctx, [item.course_id], ids)
    return ids.filter((id) => rules.state(activity, id) !== 'hidden')
  },
}

/* Categories */

/** Columns of grade_categories. */
export type CategoryData = Partial<Omit<GradeCategory, 'id' | 'course_id' | 'position' | 'created_at' | 'updated_at'>>

const freshCategory: Required<CategoryData> = {
  parent_id: null,
  name: null,
  aggregation: 'natural',
  exclude_empty: true,
  drop_lowest: 0,
  keep_highest: 0,
  min_points: 0,
  max_points: 100,
  pass_points: null,
  weight: null,
  extra_credit: false,
  display: null,
  decimals: null,
  is_visible: true,
  hidden_until: null,
  locked: false,
  hides_partial_total: false,
}
const categoryColumns = Object.keys(freshCategory) as (keyof CategoryData)[]
/** The course total has none of the first; only the course total has the last. */
const insideOnly = ['parent_id', 'name', 'weight', 'extra_credit', 'is_visible', 'hidden_until', 'locked'] as const
const rootOnly = ['hides_partial_total'] as const

/** Adds a category, or changes one. Pass the course total (tree.root) to change how the whole course adds up. */
export async function saveCategory(ctx: Context, courseId: number, data: CategoryData, category?: Pick<GradeCategory, 'id'> | null): Promise<GradeCategory> {
  return inTransaction(ctx, async (ctx) => {
    const root = await rootOf(ctx, courseId)
    const known = !category ? null : category.id === 0 ? root : await findCategory(ctx, category.id, courseId)
    const isRoot = known?.id === root.id
    const old: GradeCategory = known ?? { ...root, ...freshCategory, parent_id: root.id }
    const next = { ...old, ...without(defined(data), isRoot ? insideOnly : [...rootOnly, 'parent_id']) }
    roundPoints(next)
    settleHiding(old, next)

    if (!isRoot && data.parent_id !== undefined) {
      const into = await parentFor(ctx, courseId, root, known, data.parent_id)
      next.parent_id = into.id
      inherit(next, into)
    }

    const changed = changes(categoryColumns, known ?? ({} as GradeCategory), next)
    if (Object.keys(changed).length === 0) return next

    let { id } = next
    if (known) {
      await saveCategoryRow(ctx, known, changed)
    } else {
      const now = new Date()
      const added = await ctx.db
        .insertInto('grade_categories')
        .values({ ...changed, course_id: courseId, position: await nextPosition(ctx, courseId), created_at: now, updated_at: now })
        .returning('id')
        .executeTakeFirstOrThrow()
      id = added.id
    }
    await audit(ctx, 'grade.changed', { subject: ['grade_category', id], courseId, data: { old: known ? only(known, changed) : {}, new: changed } })
    await arrange(ctx, courseId)

    if (known && !isRoot) {
      await cover(ctx, next, {
        ...('is_visible' in changed || 'hidden_until' in changed ? pick(next, ['is_visible', 'hidden_until']) : {}),
        ...('locked' in changed ? { locked: next.locked } : {}),
      })
    }

    return findCategory(ctx, id, courseId)
  })
}

async function saveCategoryRow(ctx: Context, category: GradeCategory, changed: CategoryData): Promise<void> {
  await ctx.db
    .updateTable('grade_categories')
    .set({ ...changed, updated_at: new Date() })
    .where('id', '=', category.id)
    .execute()
  await totalsChanged(ctx, category.course_id)
}

/** What is inside moves up to the category around it. */
export async function deleteCategory(ctx: Context, category: GradeCategory): Promise<void> {
  const upId = category.parent_id
  if (upId === null) return missing()

  await inTransaction(ctx, async (ctx) => {
    const up = await findCategory(ctx, upId, category.course_id)
    await ctx.db
      .updateTable('grade_items')
      .set({ category_id: up.parent_id === null ? null : up.id })
      .where('category_id', '=', category.id)
      .execute()
    await ctx.db.updateTable('grade_categories').set({ parent_id: up.id }).where('parent_id', '=', category.id).execute()
    await audit(ctx, 'grade.changed', { subject: ['grade_category', category.id], courseId: category.course_id, data: { deleted: category.name } })
    await ctx.db.deleteFrom('grade_categories').where('id', '=', category.id).execute()
    await arrange(ctx, category.course_id)
    await totalsChanged(ctx, category.course_id)
  })
}

/** Puts an item or category in a category (null = directly in the course) at a place counted from 0, by default last. */
export async function move(ctx: Context, what: TreeNode<Item, GradeCategory>, parentId: number | null, place = Number.POSITIVE_INFINITY): Promise<void> {
  const courseId = what.node.course_id

  await inTransaction(ctx, async (ctx) => {
    if (what.kind === 'item') await updateItem(ctx, what.node, { category_id: parentId })
    else await saveCategory(ctx, courseId, { parent_id: parentId }, what.node)

    const isIt = (one: TreeNode<Item, GradeCategory>) => one.kind === what.kind && one.node.id === what.node.id
    const siblings = Object.values((await tree(ctx, courseId)).inside).find((nodes) => nodes.some(isIt)) ?? []
    const others = siblings.filter((one) => !isIt(one))
    others.splice(Math.max(0, Math.min(place, others.length)), 0, ...siblings.filter(isIt))
    await number(ctx, others)
    await arrange(ctx, courseId)
  })
}

type Hiding = { is_visible: boolean; hidden_until: Date | null }

/** A date to come hides until then, and what is visible has no date. */
function settleHiding(old: Hiding, next: Hiding): void {
  if (next.hidden_until !== null && !same(next.hidden_until, old.hidden_until)) next.is_visible = isPast(next.hidden_until)
  if (next.is_visible) next.hidden_until = null
}

/** What is put in a hidden or locked category becomes hidden or locked too. */
function inherit(node: Hiding & { locked: boolean }, into: GradeCategory): void {
  if (!into.is_visible && node.is_visible) {
    node.is_visible = false
    node.hidden_until = into.hidden_until
  }
  node.locked ||= into.locked
}

/** Gives a category these settings, with everything inside it at any depth. */
async function cover(ctx: Context, category: GradeCategory, flags: Partial<Hiding & { locked: boolean }>): Promise<void> {
  if (Object.keys(flags).length === 0) return
  const { course_id: courseId } = category

  await inTransaction(ctx, async (ctx) => {
    const isRoot = category.parent_id === null

    if (!isRoot) {
      const own = await findCategory(ctx, category.id, courseId)
      const changed = changes(['is_visible', 'hidden_until', 'locked'], own, { ...own, ...flags })
      if (Object.keys(changed).length > 0) {
        await saveCategoryRow(ctx, own, changed)
        await audit(ctx, 'grade.changed', { subject: ['grade_category', category.id], courseId, data: { new: flags } })
      }
    }

    const until = flags.hidden_until ?? null
    for (const { kind, node } of treeRows(await tree(ctx, courseId), isRoot ? null : category)) {
      if (kind === 'total') continue
      // Something that is hidden for longer, or without a date, must not come out on this date.
      const longer = until !== null && !node.is_visible && (node.hidden_until === null || node.hidden_until > until)
      const own = longer ? without(flags, ['is_visible', 'hidden_until']) : flags
      if (kind === 'category') await saveCategoryRow(ctx, node, own)
      else await updateItem(ctx, node, flags.locked === false ? { ...own, lock_after: null } : own)
    }
  })
}

/** A category with something visible in it is not hidden any more, so what is added later shows as well. */
async function openAbove(ctx: Context, categoryId: number | null): Promise<void> {
  for (let id = categoryId; id !== null; ) {
    const category = await ctx.db.selectFrom('grade_categories').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
    if (!category.is_visible) await saveCategoryRow(ctx, category, { is_visible: true, hidden_until: null })
    id = category.parent_id
  }
}

/** The row of the course total. The course is locked, so two people cannot make it twice; people who only refer to the course go on. */
async function rootOf(ctx: Context, courseId: number): Promise<GradeCategory> {
  await ctx.db.selectFrom('courses').select('id').where('id', '=', courseId).forNoKeyUpdate().execute()
  const known = await ctx.db.selectFrom('grade_categories').selectAll().where('course_id', '=', courseId).where('parent_id', 'is', null).executeTakeFirst()
  if (known) return known

  const now = new Date()
  return ctx.db.insertInto('grade_categories').values({ course_id: courseId, created_at: now, updated_at: now }).returningAll().executeTakeFirstOrThrow()
}

/** The category to put `category` in, refusing another course, itself and anything inside it. */
async function parentFor(ctx: Context, courseId: number, root: GradeCategory, category: GradeCategory | null, parentId: number | null): Promise<GradeCategory> {
  const all = new Map((await categoriesOf(ctx, [courseId])).map((one) => [one.id, one]))
  const parent = parentId === null ? root : all.get(parentId)

  for (let up = parent; up && up.id !== category?.id; up = all.get(up.parent_id ?? 0)) {
    if (up.parent_id === null) return parent as GradeCategory
  }
  return fieldErrors({ parent_id: 'Choose another category.' })
}

/** Numbers categories and items from top to bottom, so a flat list has the same order as the tree. */
async function arrange(ctx: Context, courseId: number): Promise<void> {
  await number(
    ctx,
    treeRows(await tree(ctx, courseId)).filter((one) => one.kind !== 'total'),
  )
}

async function number(ctx: Context, nodes: TreeNode<Item, GradeCategory>[]): Promise<void> {
  const moved = nodes.map(({ kind, node }, index) => ({ kind, id: node.id, old: node.position, position: index + 1 })).filter((one) => one.old !== one.position)

  for (const [kind, table] of [
    ['item', 'grade_items'],
    ['category', 'grade_categories'],
  ]) {
    const some = moved.filter((one) => one.kind === kind)
    if (some.length === 0) continue
    await sql`update ${sql.table(table as string)} old set position = new.position
      from unnest(${some.map((one) => one.id)}::bigint[], ${some.map((one) => one.position)}::int[]) as new (id, position) where old.id = new.id`.execute(ctx.db)
  }
}

async function nextPosition(ctx: Context, courseId: number): Promise<number> {
  const { rows } = await sql<{ next: number }>`select 1 + greatest(0,
    (select max(position) from grade_items where course_id = ${courseId}),
    (select max(position) from grade_categories where course_id = ${courseId})) as next`.execute(ctx.db)
  return (rows[0] as { next: number }).next
}

/* Totals and lists */

/** An item with one student's grade. */
export type StudentItem = Item & { grade: Grade | null }

async function withGrades(ctx: Context, all: Item[], userId: number): Promise<StudentItem[]> {
  const own = await ctx.db
    .selectFrom('grades')
    .selectAll()
    .where('user_id', '=', userId)
    .where('grade_item_id', '=', oneOf(all.map((item) => item.id)))
    .execute()
  const byItem = new Map(own.map((grade) => [grade.grade_item_id, grade]))
  return all.map((item) => ({ ...item, grade: byItem.get(item.id) ?? null }))
}

/**
 * The items a student may see in these courses, each with their own grade. A hidden activity is left out unless they
 * already have a mark, so its title cannot leak. So is an item whose grade was hidden for this student alone.
 */
export async function forStudent(ctx: Context, courseIds: number[], userId: number): Promise<StudentItem[]> {
  const theirs = sql`select from grades where grades.grade_item_id = grade_items.id and grades.user_id = ${userId}`
  const all = await readItems(
    ctx,
    sql`grade_items.course_id = ${oneOf(courseIds)} and grade_items.is_visible and grade_items.type != 'none'
      and (grade_items.activity_id is null or ${visibleToStudents()} or exists (${theirs} and grades.points is not null))
      and not exists (${theirs} and grades.is_hidden)`,
  )
  return withGrades(ctx, all, userId)
}

/**
 * forStudent() for a page: with the student's own dates on each activity, and without the activities "Restrict access"
 * keeps secret, unless they already have a mark. Not part of forStudent(), because the restrictions ask for marks themselves.
 */
export async function listedFor(ctx: Context, courseIds: number[], userId: number): Promise<StudentItem[]> {
  const all = await forStudent(ctx, courseIds, userId)
  const secret = new Set(await availability.hiddenIds(ctx, userId))
  const dates = await ownDates(ctx, { courseIds }, [userId])

  return all
    .filter((item) => item.activity_id === null || !secret.has(item.activity_id) || (item.grade?.points ?? null) !== null)
    .map((item) => {
      if (!item.activity) return item
      const { opens_at, due_at, closes_at } = dates(item.activity, userId)
      return { ...item, activity: { ...item.activity, opens_at, due_at, closes_at } }
    })
}

/** For totals() of shared/grades.ts. */
export const gradesByItem = (all: StudentItem[]): Record<number, Grade | null> => Object.fromEntries(all.map((item) => [item.id, item.grade]))

/** One person's totals in several courses, by course id. Never stored, always worked out. */
export async function totalsIn(ctx: Context, courseIds: number[], userId: number, releasedOnly: boolean): Promise<Map<number, Totals>> {
  const categories = await categoriesOf(ctx, courseIds)
  const all = releasedOnly ? await forStudent(ctx, courseIds, userId) : await withGrades(ctx, await items(ctx, courseIds), userId)

  return new Map(
    courseIds.map((id) => {
      const own = all.filter((item) => item.course_id === id)
      const course = makeTree(
        categories.filter((one) => one.course_id === id),
        own,
      )
      return [id, totals(course, gradesByItem(own))]
    }),
  )
}

/** Both figures are percentages; percent is null when nothing is marked. */
export async function total(ctx: Context, courseId: number, userId: number, releasedOnly: boolean): Promise<Pick<Totals, 'percent' | 'markedShare'>> {
  const { percent, markedShare } = (await totalsIn(ctx, [courseId], userId, releasedOnly)).get(courseId) as Totals
  return { percent, markedShare }
}

/**
 * For .where(): the active students of a course that this member of staff may see, or only those of one group. With
 * separate groups an assistant sees the groups they belong to.
 *
 * @param column with the id of a person, such as 'users.id'
 */
export async function studentsWhere(ctx: Context, course: Course, column: string, groupId?: number | null): Promise<Expression<SqlBool>> {
  if (groupId != null && !(await groups.courseChoices(ctx, course)).some((group) => group.id === groupId)) missing()
  return sql<SqlBool>`(${sql.ref(column)} in (select enrolments.user_id from enrolments where enrolments.course_id = ${course.id} and enrolments.role = 'student' and ${isCurrent()})
    and ${await groups.limitCourse(ctx, course, column, groupId)})`
}

/** The same people, by name. */
export async function students(ctx: Context, course: Course, groupId?: number | null): Promise<{ id: number; name: string; email: string }[]> {
  return ctx.db
    .selectFrom('users')
    .select(['id', 'name', 'email'])
    .where(await studentsWhere(ctx, course, 'users.id', groupId))
    .orderBy('name')
    .orderBy('id')
    .execute()
}

/** For .where() on 'grades': the grades of these items that this member of staff may see. An order or an average of all of them tells about the rest. */
export async function reachable(ctx: Context, all: Item[]): Promise<Expression<SqlBool>> {
  const limits: Expression<SqlBool>[] = [sql`grades.grade_item_id = ${oneOf(all.map((item) => item.id))}`]

  for (const { id, activity } of all) {
    // Only an assistant in an activity with separate groups is ever limited here.
    if (activity && (await groups.visibleGroups(ctx, activity)) !== null) {
      limits.push(sql`(grades.grade_item_id != ${id} or ${await groups.limit(ctx, activity, 'grades.user_id')})`)
    }
  }
  return sql<SqlBool>`(${sql.join(limits, sql` and `)})`
}

export type MarkedGrade = Grade & { marker_name: string | null }

/** The grades of these students that this member of staff may see, by student id and then item id. */
export async function gradesFor(ctx: Context, all: Item[], studentIds: number[]): Promise<Map<number, Record<number, MarkedGrade>>> {
  const rows = await ctx.db
    .selectFrom('grades')
    .leftJoin('users as marker', 'marker.id', 'grades.graded_by')
    .selectAll('grades')
    .select('marker.name as marker_name')
    .where(await reachable(ctx, all))
    .where('grades.user_id', '=', oneOf(studentIds))
    .execute()
  const byStudent = Map.groupBy(rows, (grade) => grade.user_id)
  return new Map(studentIds.map((id) => [id, Object.fromEntries((byStudent.get(id) ?? []).map((grade) => [grade.grade_item_id, grade]))]))
}

export type Statistics = { average: number; lowest: number; highest: number; marks: number }

/**
 * Average, lowest and highest mark by item id. Excluded grades are left out, and those this person may not see.
 *
 * @param of studentsWhere(ctx, course, 'grades.user_id')
 */
export async function statistics(ctx: Context, all: Item[], of: Expression<SqlBool>): Promise<Record<number, Statistics>> {
  const rows = await ctx.db
    .selectFrom('grades')
    .select([
      'grade_item_id',
      sql<number>`avg(points)`.as('average'),
      sql<number>`min(points)`.as('lowest'),
      sql<number>`max(points)`.as('highest'),
      sql<number>`count(*)`.as('marks'),
    ])
    .where(await reachable(ctx, all))
    .where(of)
    .where('points', 'is not', null)
    .where('excluded', '=', false)
    .groupBy('grade_item_id')
    .execute()
  return Object.fromEntries(rows.map(({ grade_item_id, ...figures }) => [grade_item_id, figures]))
}

export type TotalStatistics = { percent: number; points: number; min: number; max: number; lowest: number; highest: number; marks: number }

/**
 * Average, lowest and highest total of each category, the course total under 0, over the students who have one. The
 * average fits formatTotal().
 *
 * @param of studentsWhere(ctx, course, 'grades.user_id')
 */
export async function totalStatistics(ctx: Context, course: GradeTree, all: Item[], of: Expression<SqlBool>): Promise<Record<number, TotalStatistics>> {
  // Only what the sums need: this reads every grade of the course.
  const rows = await ctx.db
    .selectFrom('grades')
    .select(['grade_item_id', 'user_id', 'points', 'excluded'])
    .where(await reachable(ctx, all))
    .where(of)
    .where('points', 'is not', null)
    .orderBy('user_id')
    .execute()
  const byCategory: Record<string, { percent: number; points: number; min: number }[]> = {}

  for (const own of Map.groupBy(rows, (grade) => grade.user_id).values()) {
    const grades: Record<number, TreeGrade> = Object.fromEntries(own.map((grade) => [grade.grade_item_id, grade]))
    for (const [id, { percent, points, min }] of Object.entries(totals(course, grades).categories)) {
      byCategory[id] ??= []
      if (percent !== null && points !== null) byCategory[id].push({ percent, points, min })
    }
  }

  const average = (numbers: number[]) => numbers.reduce((sum, one) => sum + one, 0) / numbers.length
  return Object.fromEntries(
    Object.entries(byCategory)
      .filter(([, list]) => list.length > 0)
      .map(([id, list]) => {
        const percents = list.map((one) => one.percent)
        const [percent, points, min] = [average(percents), average(list.map((one) => one.points)), average(list.map((one) => one.min))]
        const max = min + (percent > 0 ? (100 * (points - min)) / percent : 1)
        return [id, { percent, points, min, max, lowest: Math.min(...percents), highest: Math.max(...percents), marks: list.length }]
      }),
  )
}

/** Some courses keep every total from a student for as long as one of their grades is hidden. */
export async function showsTotals(ctx: Context, courseId: number, userId: number): Promise<boolean> {
  const root = (await categoriesOf(ctx, [courseId])).find((one) => one.parent_id === null)
  if (!root?.hides_partial_total) return true

  const hidden = await readItems(
    ctx,
    sql`grade_items.course_id = ${courseId} and grade_items.type in ('value', 'scale') and (grade_items.activity_id is null or ${visibleToStudents()})
      and (not grade_items.is_visible or exists (
        select from grades where grades.grade_item_id = grade_items.id and grades.user_id = ${userId} and grades.is_hidden))`,
  )
  return hidden.length === 0
}

/* How grades are shown */

export type Scale = Selectable<DB['scales']>

/** The scales a course may use: its own and those of the site. Null for only those of the site. */
export async function scalesFor(ctx: Context, courseId: number | null): Promise<Scale[]> {
  return ctx.db
    .selectFrom('scales')
    .selectAll()
    .where('deleted_at', 'is', null)
    .where(sql<SqlBool>`(course_id is null or course_id = ${courseId})`)
    .orderBy('name')
    .orderBy('id')
    .execute()
}

/** The course's own letters, else those of the site, else the built-in ones. Highest first. */
export async function letters(ctx: Context, courseId: number | null): Promise<Letter[]> {
  const rows = await ctx.db
    .selectFrom('grade_letters')
    .select(['letter', 'lower_percent', 'course_id'])
    .where(sql<SqlBool>`(course_id is null or course_id = ${courseId})`)
    .orderBy('lower_percent', 'desc')
    .execute()
  const own = rows.filter((one) => one.course_id !== null)
  const used = own.length > 0 ? own : rows
  return used.length > 0 ? used.map(({ letter, lower_percent }) => ({ letter, lower_percent })) : LETTERS
}

/** What this course uses where an item or category says nothing. For formatGrade() and formatTotal(). */
export async function shown(ctx: Context, courseId: number): Promise<Shown> {
  const root = (await categoriesOf(ctx, [courseId])).find((one) => one.parent_id === null)
  return {
    display: (root?.display as Shown['display'] | null | undefined) ?? ((await settings.get(ctx, 'grades_show_percent')) ? 'real_percent' : 'real'),
    decimals: root?.decimals ?? (await settings.get(ctx, 'grades_decimal_places')),
    letters: await letters(ctx, courseId),
  }
}

/* The column of an activity that only has a grade under some of its settings */

/** Also when it is out of the gradebook, so the settings form remembers the maximum. */
export async function findColumn(ctx: Context, activityId: number): Promise<GradeItem | null> {
  return (await ctx.db.selectFrom('grade_items').selectAll().where('activity_id', '=', activityId).executeTakeFirst()) ?? null
}

/** Back with its old grades, if it was taken out before. */
export async function openColumn(ctx: Context, activity: Activity): Promise<Item> {
  const item = await findColumn(ctx, activity.id)
  if (item?.deleted_at) await restoreItem(ctx, item)
  return itemFor(ctx, activity)
}

/** Takes the column out of the gradebook. Its grades are kept for when it comes back. The reason is shown when the completion rule needs a grade. */
export async function closeColumn(ctx: Context, activity: Activity, reason: string): Promise<void> {
  if (activity.completion_rule === 'graded' || activity.completion_rule === 'passed') fieldErrors({ completion_rule: reason })
  const item = await findColumn(ctx, activity.id)
  if (item?.deleted_at === null) await deleteItem(ctx, item)
}

/* Small tools */

const second = (value: Date) => Math.floor(value.getTime() / 1000)
/** Dates are stored to the second. */
const same = (a: unknown, b: unknown) => (a instanceof Date && b instanceof Date ? second(a) === second(b) : a === b)

const pick = <Row extends object, Column extends keyof Row>(from: Row, columns: readonly Column[]) =>
  Object.fromEntries(columns.filter((column) => column in from).map((column) => [column, from[column]])) as Pick<Row, Column>

const without = <Row extends object, Column extends keyof Row>(from: Row, columns: readonly Column[]) =>
  Object.fromEntries(Object.entries(from).filter(([column]) => !columns.includes(column as Column))) as Omit<Row, Column>

/** The old values of what changed. */
const only = <Row extends object>(from: Row, changed: Partial<Row>) => pick(from, Object.keys(changed) as (keyof Row)[])

/** The new values of the columns that are not the same any more. */
const changes = <Row extends object, Column extends keyof Row>(columns: readonly Column[], old: Row, next: Row) =>
  pick(
    next,
    columns.filter((column) => !same(old[column], next[column])),
  ) as Partial<Pick<Row, Column>>

type Defined<Values> = { [Key in keyof Values]: Exclude<Values[Key], undefined> }
const defined = <Values extends object>(values: Values) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as Defined<Values>
