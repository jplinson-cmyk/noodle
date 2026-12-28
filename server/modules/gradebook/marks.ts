import type { z } from 'zod'
import { type Cells, markMessage, readMark, type savedMark } from '../../../shared/gradebook.ts'
import { formatGrade, takesPoints } from '../../../shared/grades.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, missing } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import { time } from '../../core/time.ts'
import { cellOf, markedCourse } from './course.ts'

/** One mark at a time: a cell of the table, the dialog about it, and what a line of "Single view" does. */

type Cell = { courseId: number; itemId: number; studentId: number }

/** The number, or null for an empty cell. */
export const pointsIn = (item: gradebook.Item, typed: string): number | null => {
  const points = readMark(item, typed)
  return points === undefined ? fieldErrors({ points: markMessage(item) }) : points
}

/** One cell of the table. An empty value clears the mark. Answers what to read out. */
export async function saveMark(ctx: PersonContext, { courseId, itemId, studentId, value }: Cell & { value: string }): Promise<string> {
  const { item, student } = await cellOf(ctx, await markedCourse(ctx, courseId), itemId, studentId)
  const grade = await gradebook.record(ctx, item, student.id, pointsIn(item, value), { markerId: ctx.user.id, source: 'gradebook' })
  const about = `${student.name}, ${gradebook.itemTitle(item)}.`
  return grade.points === null ? `Mark cleared: ${about}` : `Saved ${item.words?.[grade.points - 1] ?? grade.points}: ${about}`
}

const markOf = (ctx: PersonContext, itemId: number, studentId: number) =>
  ctx.db
    .selectFrom('grades')
    .leftJoin('users as marker', 'marker.id', 'grades.graded_by')
    .selectAll('grades')
    .select('marker.name as marker_name')
    .where('grades.grade_item_id', '=', itemId)
    .where('grades.user_id', '=', studentId)
    .executeTakeFirst()

export async function details(ctx: PersonContext, { courseId, itemId, studentId }: Cell) {
  const { item, student } = await cellOf(ctx, await markedCourse(ctx, courseId), itemId, studentId)
  const grade = await markOf(ctx, item.id, student.id)
  return {
    item: { ...rangeOf(item), title: gradebook.itemTitle(item), words: item.words, isLocked: gradebook.isLocked(item) },
    student: student.name,
    given: grade?.points == null ? null : { by: grade.marker_name, at: grade.updated_at },
    isOverridden: grade?.overridden ?? false,
    back: grade ? wayBack(item, grade) : null,
    form: {
      points: String(grade?.points ?? ''),
      feedback: grade?.feedback ?? '',
      excluded: grade?.excluded ?? false,
      is_hidden: grade?.is_hidden ?? false,
      hidden_until: (await time.forInput(ctx, grade?.hidden_until ?? null)) || null,
      locked: grade?.locked ?? false,
    },
  }
}

export const rangeOf = ({ type, min_points, max_points }: gradebook.Item) => ({ type, min_points, max_points })

/** Whether the mark of the activity can come back in place of the one that was typed. */
export const wayBack = (item: gradebook.Item, grade: Pick<gradebook.Grade, 'graded_by' | 'overridden'>): 'quiz' | 'activity' | null =>
  item.activity?.type === 'quiz' && grade.graded_by !== null ? 'quiz' : grade.overridden ? 'activity' : null

export async function saveDetails(ctx: PersonContext, { courseId, itemId, studentId, shown, ...typed }: Cell & z.infer<typeof savedMark>): Promise<void> {
  const { item, student } = await cellOf(ctx, await markedCourse(ctx, courseId), itemId, studentId)
  const until = typed.is_hidden ? await time.toUtc(ctx, typed.hidden_until, 'hidden_until') : null
  await inTransaction(ctx, async (ctx) => {
    await gradebook.hold(ctx, [item.id])
    const now = cellsOf(await gradebook.row(ctx, item.id, student.id))
    // What nobody touched stays as it is by now: another attempt may have been marked while the dialog was open.
    const own = {
      points: typed.points === shown.points ? now.points : typed.points,
      feedback: typed.feedback === shown.feedback ? now.feedback : typed.feedback,
    }
    await store(ctx, item, student.id, own, { excluded: typed.excluded, is_hidden: typed.is_hidden, hidden_until: until, locked: typed.locked })
  })
}

/** One grade with its options. Unlocking and hiding come first and locking last, so that the mark can be saved and nobody is told about a hidden one. Call hold() before. */
export async function store(
  ctx: PersonContext,
  item: gradebook.Item,
  studentId: number,
  typed: { points: string; feedback: string },
  { locked, ...flags }: gradebook.Flags,
): Promise<void> {
  const points = takesPoints(item) ? pointsIn(item, typed.points) : null
  const before = await gradebook.flag(ctx, item, studentId, locked ? flags : { ...flags, locked })
  if (points !== before.points || typed.feedback.trim() !== (before.feedback ?? '')) {
    await gradebook.record(ctx, item, studentId, points, { feedback: typed.feedback, markerId: ctx.user.id, source: 'gradebook' })
  }
  if (locked) await gradebook.flag(ctx, item, studentId, { locked })
}

/** Gives up the mark that was typed over the one of the activity. For a quiz this also works the score out again. */
export async function useActivityMark(ctx: PersonContext, { courseId, itemId, studentId }: Cell): Promise<void> {
  const { item, student } = await cellOf(ctx, await markedCourse(ctx, courseId), itemId, studentId)
  const grade = await markOf(ctx, item.id, student.id)
  if (!grade || wayBack(item, grade) === null) missing()
  await gradebook.record(ctx, item, student.id, null, { markerId: ctx.user.id, source: 'gradebook' })
}

/** The line of one student and one item in "Single view", as it is now. */
export const cellsOf = (grade: gradebook.Grade | null | undefined): Cells => ({
  points: String(grade?.points ?? ''),
  feedback: grade?.feedback ?? '',
  excluded: grade?.excluded ?? false,
  hidden: grade?.is_hidden ?? false,
  locked: grade?.locked ?? false,
})

export const nowIs = async (ctx: PersonContext, item: gradebook.Item, points: number | null): Promise<string> =>
  formatGrade(await gradebook.shown(ctx, item.course_id), item, points, item.words)
