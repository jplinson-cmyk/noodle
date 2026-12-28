import type { FastifyReply } from 'fastify'
import { type Selectable, type SqlBool, sql } from 'kysely'
import { isQuestion } from '../../../shared/lesson.ts'
import type { Activity, Course } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { sendTable, startDownload } from '../../core/download.ts'
import { found } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import * as groups from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import type { DB } from '../../db/client.ts'
import type { Response } from './marking.ts'
import { type Page, pagesOf } from './pages.ts'

/** What staff read about the attempts of a lesson. Callers ask for the right first; here nobody gets to see people outside their groups. */

const courseOf = async (ctx: Context, { course_id }: Activity): Promise<Course> =>
  found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', course_id).executeTakeFirst())

/** For .where() on 'lesson_attempts': the attempts that count, of the students the reader reaches. */
export async function readable(ctx: Context, activity: Activity, groupId: number | null = null) {
  const course = await courseOf(ctx, activity)
  return sql<SqlBool>`(lesson_attempts.activity_id = ${activity.id} and not lesson_attempts.is_preview
    and ${await gradebook.studentsWhere(ctx, course, 'lesson_attempts.user_id')}
    and ${await groups.limit(ctx, activity, 'lesson_attempts.user_id', groupId)})`
}

const spent = sql<number>`extract(epoch from finished_at - started_at)`

/** Scores in percent, times in seconds. */
export async function summary(ctx: Context, activity: Activity, groupId: number | null) {
  return ctx.db
    .selectFrom('lesson_attempts')
    .select([
      sql<number>`count(*)`.as('count'),
      sql<number | null>`avg(percent)`.as('average'),
      sql<number | null>`max(percent)`.as('highest'),
      sql<number | null>`min(percent)`.as('lowest'),
      sql<number | null>`avg(${spent})`.as('time'),
      sql<number | null>`max(${spent})`.as('longest'),
      sql<number | null>`min(${spent})`.as('shortest'),
    ])
    .where(await readable(ctx, activity, groupId))
    .where('finished_at', 'is not', null)
    .executeTakeFirstOrThrow()
}

export const perPage = { students: 50, essays: 20 }

/** One page of the students with their attempts. */
export async function students(ctx: Context, activity: Activity, groupId: number | null, page: number) {
  const list = ctx.db
    .selectFrom('users')
    .where(await gradebook.studentsWhere(ctx, await courseOf(ctx, activity), 'users.id'))
    .where(await groups.limit(ctx, activity, 'users.id', groupId))
  const [{ total }, people] = await Promise.all([
    list.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow(),
    list
      .select(['id', 'name'])
      .orderBy('name')
      .orderBy('id')
      .limit(perPage.students)
      .offset((page - 1) * perPage.students)
      .execute(),
  ])
  const attempts = await ctx.db
    .selectFrom('lesson_attempts')
    .select(['id', 'user_id', 'started_at', 'finished_at', 'percent'])
    .where(await readable(ctx, activity, groupId))
    .where('user_id', '=', oneOf(people.map((person) => person.id)))
    .orderBy('number')
    .execute()
  const byStudent = Map.groupBy(attempts, (attempt) => attempt.user_id)
  return {
    total,
    students: people.map(({ id, name }) => ({ id, name, attempts: (byStudent.get(id) ?? []).map(({ user_id: _, ...attempt }) => attempt) })),
  }
}

/** How often each question was tried and what people answered: the ten most given answers, and of equal ones the first that came. */
export async function questions(ctx: Context, activity: Activity, groupId: number | null) {
  const tries = ctx.db
    .selectFrom('lesson_answers')
    .innerJoin('lesson_attempts', 'lesson_attempts.id', 'lesson_answers.lesson_attempt_id')
    .where('lesson_answers.max_points', 'is not', null)
    .where(await readable(ctx, activity, groupId))
  const [pages, counts, given] = await Promise.all([
    pagesOf(ctx, activity.id),
    tries
      .select(['lesson_answers.lesson_page_id', sql<number>`count(*)`.as('tries'), sql<number>`count(*) filter (where is_correct)`.as('right')])
      .groupBy('lesson_answers.lesson_page_id')
      .execute(),
    ctx.db
      .selectFrom(
        tries
          .innerJoin('lesson_pages', (join) => join.onRef('lesson_pages.id', '=', 'lesson_answers.lesson_page_id').on('lesson_pages.type', '!=', 'essay'))
          .innerJoinLateral(
            sql<{ text: string; place: number }>`json_array_elements_text(lesson_answers.response->'texts') with ordinality`.as<'given'>(sql`given(text, place)`),
            (join) => join.onTrue(),
          )
          .select(['lesson_answers.lesson_page_id', 'given.text', sql<number>`count(*)`.as('count')])
          .select(sql<number>`row_number() over (partition by lesson_answers.lesson_page_id order by count(*) desc, min(lesson_answers.id), min(given.place))`.as('rank'))
          .groupBy(['lesson_answers.lesson_page_id', 'given.text'])
          .as('counted'),
      )
      .select(['lesson_page_id', 'text', 'count'])
      .where('rank', '<=', 10)
      .orderBy('lesson_page_id')
      .orderBy('rank')
      .execute(),
  ])
  const count = new Map(counts.map((row) => [row.lesson_page_id, row]))
  const answers = Map.groupBy(given, (row) => row.lesson_page_id)
  return pages
    .filter((page) => isQuestion(page.type))
    .map(({ id, title, type }) => ({
      id,
      title,
      essay: type === 'essay',
      tries: count.get(id)?.tries ?? 0,
      right: count.get(id)?.right ?? 0,
      answers: (answers.get(id) ?? []).map(({ text, count }) => ({ text, count })),
    }))
}

/** The report on screen, for everyone in the chosen group and not only one page of them. */
export async function download(ctx: PersonContext, activity: Activity, report: string | null, groupId: number | null, reply: FastifyReply): Promise<FastifyReply> {
  // Before the log says that somebody took it: a group that is not theirs is a 404.
  const where = await readable(ctx, activity, groupId)
  await startDownload(ctx, 'lesson_report.downloaded', { subject: ['activity', activity.id], courseId: activity.course_id })

  if (report === 'questions') {
    const rows = (await questions(ctx, activity, groupId)).map((one) => [
      one.title,
      one.tries,
      one.essay ? null : one.right,
      one.answers.map(({ text, count }) => `${text} (${count})`).join('\n'),
    ])
    return sendTable(reply, 'csv', `${activity.title} questions`, ['Question', 'Tries', 'Right', 'Answers'], rows)
  }

  const attempts = await ctx.db
    .selectFrom('lesson_attempts')
    .innerJoin('users', 'users.id', 'lesson_attempts.user_id')
    .select(['users.name', 'users.email', 'number', 'started_at', 'finished_at', 'percent', sql<number | null>`round(${spent} / 60, 1)`.as('minutes')])
    .where(where)
    .orderBy('users.name')
    .orderBy('users.id')
    .orderBy('number')
    .execute()
  const rows = await Promise.all(
    attempts.map(async (one) => [one.name, one.email, one.number, await time.show(ctx, one.started_at), await time.show(ctx, one.finished_at), one.minutes, one.percent]),
  )
  return sendTable(reply, 'csv', `${activity.title} attempts`, ['Name', 'Email', 'Attempt', 'Started', 'Finished', 'Minutes', 'Score %'], rows)
}

type AnswerRow = Selectable<DB['lesson_answers']>
export const textsOf = (answer: Pick<AnswerRow, 'response'>): string[] => (answer.response as Response | null)?.texts ?? []

/** Every question of one attempt with its tries, in the order in which they were first answered. A page that was deleted later still counts. */
export async function tries(ctx: Context, attemptId: number): Promise<{ page: Pick<Page, 'id' | 'type' | 'title' | 'body'>; rows: AnswerRow[] }[]> {
  const rows = await ctx.db.selectFrom('lesson_answers').selectAll().where('lesson_attempt_id', '=', attemptId).where('max_points', 'is not', null).orderBy('id').execute()
  const pages = await ctx.db
    .selectFrom('lesson_pages')
    .select(['id', 'type', 'title', 'body'])
    .where('id', '=', oneOf(rows.map((row) => row.lesson_page_id)))
    .execute()
  return [...Map.groupBy(rows, (row) => row.lesson_page_id)].map(([id, rows]) => ({ page: found(pages.find((page) => page.id === id)) as Page, rows }))
}

/** The essays of finished attempts that the reader may mark. Those of a deleted page too, or their attempt could stay without a score. */
export async function essays(ctx: Context, activity: Activity) {
  return ctx.db
    .selectFrom('lesson_answers')
    .innerJoin('lesson_attempts', 'lesson_attempts.id', 'lesson_answers.lesson_attempt_id')
    .innerJoin('lesson_pages', 'lesson_pages.id', 'lesson_answers.lesson_page_id')
    .innerJoin('users', 'users.id', 'lesson_attempts.user_id')
    .where('lesson_answers.max_points', 'is not', null)
    .where('lesson_attempts.finished_at', 'is not', null)
    .where('lesson_pages.type', '=', 'essay')
    .where(await readable(ctx, activity))
}
