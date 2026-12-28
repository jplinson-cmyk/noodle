import type { Cells } from '../../../shared/gradebook.ts'
import { markMessage, readMark } from '../../../shared/gradebook.ts'
import { formatGrade, takesPoints } from '../../../shared/grades.ts'
import type { Course } from '../../core/activities.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found, missing } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import { groupsOf, limit, visibleGroups } from '../../core/groups.ts'
import { itemChoices, markedCourse } from './course.ts'
import { cellsOf, nowIs, rangeOf, store, wayBack } from './marks.ts'

/** "Single view": all grades of one item, or all grades of one student, in one form. */

export type Side = { courseId: number; item: number | null; student: number | null; group: number | null }

type Line = { id: number; item: gradebook.Item; student: { id: number; name: string }; grade: gradebook.Grade | null }

/** The lines the reader may see, by the id of the other side: a student or an item. Null while nothing is chosen. */
async function linesOf(ctx: PersonContext, course: Course, { item: itemId, student: studentId, group }: Side): Promise<Line[] | null> {
  if (itemId === null && studentId === null) return null
  const people = ctx.db
    .selectFrom('users')
    .select(['id', 'name'])
    .where(await gradebook.studentsWhere(ctx, course, 'users.id', group))
    .orderBy('name')
    .orderBy('id')

  if (itemId !== null) {
    const item = await gradebook.findItem(ctx, itemId, course.id)
    const students = await (item.activity ? people.where(await limit(ctx, item.activity, 'users.id')) : people).execute()
    const grades = await gradebook.gradesFor(
      ctx,
      [item],
      students.map((one) => one.id),
    )
    return students.map((student) => ({ id: student.id, item, student, grade: grades.get(student.id)?.[item.id] ?? null }))
  }

  const student = await people.where('users.id', '=', studentId).executeTakeFirst()
  // Somebody outside the chosen group. Without one they are not in the course.
  if (!student) return group === null ? missing() : []
  // Asked once for all items, where reaches() asks for each.
  const theirs = new Set((await groupsOf(ctx, student.id, course.id)).map((one) => one.id))
  const items: gradebook.Item[] = []
  for (const item of await gradebook.items(ctx, [course.id])) {
    const seen = item.activity && (await visibleGroups(ctx, item.activity))
    if (item.type !== 'none' && (seen === null || seen.some((one) => theirs.has(one.id)))) items.push(item)
  }
  const grades = (await gradebook.gradesFor(ctx, items, [student.id])).get(student.id)
  return items.map((item) => ({ id: item.id, item, student, grade: grades?.[item.id] ?? null }))
}

/** Whether this line may be changed now. Nobody marks themselves. */
const isOpen = (ctx: PersonContext, { item, student }: Line) => !gradebook.isLocked(item) && student.id !== ctx.user.id

export async function single(ctx: PersonContext, side: Side) {
  const course = await markedCourse(ctx, side.courseId)
  const shown = await gradebook.shown(ctx, course.id)
  const [all, students] = [await gradebook.items(ctx, [course.id]), await gradebook.students(ctx, course, side.group)]
  const lines = await linesOf(ctx, course, side)
  const chosen = side.item === null ? null : found(all.find((item) => item.id === side.item))
  const scales = new Map((await gradebook.scalesFor(ctx, course.id)).map((scale) => [scale.id, scale.name]))

  return {
    items: itemChoices(all),
    students: students.map(({ id, name }) => ({ id, name })),
    /** Null: about one student. */
    item: chosen && { ...rangeOf(chosen), words: chosen.words },
    lines:
      lines?.map((line) => {
        const { id, item, student, grade } = line
        return {
          id,
          name: chosen ? student.name : gradebook.itemTitle(item),
          itemId: item.id,
          studentId: student.id,
          ...rangeOf(item),
          words: item.words,
          scale: item.scale_id === null ? null : (scales.get(item.scale_id) ?? null),
          text: takesPoints(item) ? formatGrade(shown, item, grade?.points ?? null, item.words) : '–',
          isMe: student.id === ctx.user.id,
          isOpen: isOpen(ctx, line),
          isOverridden: grade?.overridden ?? false,
          canClear: grade?.overridden === true && wayBack(item, grade) !== null,
          cells: cellsOf(grade),
        }
      }) ?? null,
  }
}

/** A line as it was when somebody started to change it, and what they made of it. */
export type Typed = { id: number; shown: Cells; typed: Cells }

const isSame = (one: Cells, other: Cells) => (Object.keys(one) as (keyof Cells)[]).every((key) => one[key] === other[key])

/** All lines or none. Answers how many grades changed. */
export async function saveSingle(ctx: PersonContext, side: Side, rows: Typed[]): Promise<number> {
  const course = await markedCourse(ctx, side.courseId)
  const lines = new Map(((await linesOf(ctx, course, side)) ?? missing()).map((line) => [line.id, line]))
  // A line that is not there any more is left alone.
  const changes = rows.flatMap(({ id, shown, typed }) => {
    const line = lines.get(id)
    return line && line.student.id !== ctx.user.id && !isSame(typed, shown) ? [{ ...line, shown, typed }] : []
  })

  return inTransaction(ctx, async (ctx) => {
    await gradebook.hold(
      ctx,
      changes.map((line) => line.item.id),
    )
    const errors: Record<string, string> = {}
    for (const { id, item, student, shown, typed } of changes) {
      // Locked until the end, so nobody gets in between.
      const now = await gradebook.row(ctx, item.id, student.id)
      if (gradebook.isLocked(item)) errors[`${id}.points`] = 'This item is locked now, so your change was not saved.'
      else if (!isSame(cellsOf(now), shown)) errors[`${id}.points`] = `Somebody else changed this grade to ${await nowIs(ctx, item, now.points)}. Save again to use yours.`
      else if (takesPoints(item) && readMark(item, typed.points) === undefined) errors[`${id}.points`] = markMessage(item)
    }
    if (Object.keys(errors).length > 0) fieldErrors(errors)

    for (const { item, student, typed } of changes) await store(ctx, item, student.id, typed, { excluded: typed.excluded, is_hidden: typed.hidden, locked: typed.locked })
    return changes.length
  })
}

/** One value in every cell, or only in the empty ones. An empty cell filled this way can still be replaced by the activity. Answers how many were filled. */
export async function fill(ctx: PersonContext, side: Side, { bulk, bulk_points }: { bulk: 'empty' | 'all'; bulk_points: string }): Promise<number> {
  const course = await markedCourse(ctx, side.courseId)
  const all = (await linesOf(ctx, course, side)) ?? missing()
  const takesValue = (grade: gradebook.Grade | null) => !grade?.locked && (bulk === 'all' || (grade?.points ?? null) === null)
  // One number cannot stand for a word in the scales of different items.
  const lines = all.filter((line) => (side.item === null ? line.item.type === 'value' : takesPoints(line.item)) && isOpen(ctx, line) && takesValue(line.grade))
  const items = [...new Map(lines.map(({ item }) => [item.id, item])).values()]
  const wrong = items.filter((item) => readMark(item, bulk_points) == null)
  if (wrong.length > 0) fieldErrors({ bulk_points: wrong.map((item) => `${gradebook.itemTitle(item)}: ${markMessage(item)}`).join('\n') })

  return inTransaction(ctx, async (ctx) => {
    await gradebook.hold(
      ctx,
      items.map((item) => item.id),
    )
    let filled = 0
    for (const { item, student } of lines) {
      // Somebody may have marked or locked it since the lines were read.
      const now = await gradebook.row(ctx, item.id, student.id)
      if (!takesValue(now)) continue
      await gradebook.record(ctx, item, student.id, readMark(item, bulk_points) as number, { markerId: ctx.user.id, source: now.points === null ? 'bulk' : 'gradebook' })
      filled++
    }
    return filled
  })
}
