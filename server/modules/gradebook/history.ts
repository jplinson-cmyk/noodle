import { type SqlBool, sql } from 'kysely'
import type { z } from 'zod'
import type { historyFilter } from '../../../shared/gradebook.ts'
import { formatGrade } from '../../../shared/grades.ts'
import type { PersonContext } from '../../core/context.ts'
import * as gradebook from '../../core/gradebook.ts'
import { time } from '../../core/time.ts'
import { itemChoices, markedCourse } from './course.ts'

/** Every change of a grade, read from the log that gradebook.record() writes. */

const perPage = 25

const sources: Record<string, string> = { gradebook: 'Gradebook', import: 'Import', bulk: 'Filled in bulk' }

/** What stands in audit_events.data. Older lines have the text of the feedback itself. */
type Values = { points?: number | string | null; feedback?: string | null; excluded?: boolean; is_hidden?: boolean; locked?: boolean }
type Data = { source?: string; feedback_changed?: boolean; old?: Values; new?: Values }

export async function history(ctx: PersonContext, filter: z.infer<typeof historyFilter> & { courseId: number; group: number | null }) {
  const course = await markedCourse(ctx, filter.courseId)
  const all = await gradebook.items(ctx, [course.id])
  const chosen = filter.item === null ? all : [await gradebook.findItem(ctx, filter.item, course.id)]
  const students = await gradebook.students(ctx, course, filter.group)

  const events = ctx.db
    .selectFrom('audit_events')
    .innerJoin('grades', 'grades.id', 'audit_events.subject_id')
    .leftJoin('users as grader', 'grader.id', 'audit_events.user_id')
    .where('audit_events.name', '=', 'grade.changed')
    .where('audit_events.subject_type', '=', 'grade')
    .where('audit_events.course_id', '=', course.id)
  // Handing in a quiz marks it, so then the event is in the student's own name.
  const automatic = sql<SqlBool>`(audit_events.user_id is null or audit_events.user_id = grades.user_id)`
  const graders = await events
    .where(sql<SqlBool>`not ${automatic}`)
    .where('grader.id', 'is not', null)
    .select(['grader.id', 'grader.name'])
    .distinct()
    .orderBy('grader.name')
    .execute()

  let query = events.where(await gradebook.reachable(ctx, chosen)).where(await gradebook.studentsWhere(ctx, course, 'grades.user_id', filter.group))
  if (filter.student !== null) query = query.where('grades.user_id', '=', filter.student)
  if (filter.grader === 'none') query = query.where(automatic)
  else if (filter.grader !== null) query = query.where('audit_events.user_id', '=', filter.grader)
  if (filter.from) query = query.where('audit_events.created_at', '>=', await time.toUtc(ctx, filter.from, 'from'))
  if (filter.to) query = query.where('audit_events.created_at', '<', await time.toUtc(ctx, Temporal.PlainDate.from(filter.to).add({ days: 1 }).toString(), 'to'))
  // A first grade has no earlier line about the same grade.
  if (filter.revised) {
    query = query.where(
      sql<SqlBool>`exists (select from audit_events earlier where earlier.subject_id = audit_events.subject_id and earlier.subject_type = 'grade' and earlier.name = 'grade.changed' and earlier.id < audit_events.id)`,
    )
  }

  const { total } = await query.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow()
  const page = Math.min(filter.page, Math.max(1, Math.ceil(total / perPage)))
  const rows = await query
    .select(['audit_events.id', 'audit_events.created_at', 'audit_events.data', 'grades.grade_item_id', 'grades.user_id as student_id', 'grader.name as grader'])
    .select(automatic.as('automatic'))
    .orderBy('audit_events.id', 'desc')
    .limit(perPage)
    .offset((page - 1) * perPage)
    .execute()

  const shown = await gradebook.shown(ctx, course.id)
  const items = new Map(all.map((item) => [item.id, item]))
  const names = new Map(students.map((student) => [student.id, student.name]))

  return {
    items: itemChoices(all),
    students: students.map(({ id, name }) => ({ id, name })),
    graders: graders.map(({ id, name }) => ({ id: id as number, name: name as string })),
    total,
    page,
    perPage,
    events: rows.flatMap((row) => {
      const item = items.get(row.grade_item_id)
      if (!item) return []
      const { source, feedback_changed, old = {}, new: next = {} } = (row.data ?? {}) as Data
      const grade = (values: Values) => ('points' in next ? formatGrade(shown, item, values.points == null ? null : Number(values.points), item.words) : null)
      const word = (value: boolean | undefined, yes: string, no: string) => (value === undefined ? [] : [value ? yes : no])
      return [
        {
          id: row.id,
          at: row.created_at,
          student: names.get(row.student_id) ?? '',
          item: gradebook.itemTitle(item),
          before: grade(old),
          after: grade(next),
          /** Null: automatic. */
          by: row.automatic ? null : (row.grader ?? 'Somebody who is not here any more'),
          source: sources[source ?? ''] ?? 'Activity',
          changes: [
            ...(feedback_changed || (old.feedback ?? null) !== (next.feedback ?? null) ? ['Feedback changed'] : []),
            ...word(next.excluded, 'Excluded', 'Counted again'),
            ...word(next.is_hidden, 'Hidden', 'Shown'),
            ...word(next.locked, 'Locked', 'Unlocked'),
          ],
        },
      ]
    }),
  }
}
