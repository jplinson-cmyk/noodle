import { randomInt } from 'node:crypto'
import type { FastifyReply } from 'fastify'
import { type Expression, type SqlBool, sql } from 'kysely'
import type { z } from 'zod'
import { type answers, type Item, isAsked, pagesOf, readAnswers, type Value } from '../../../shared/feedback.ts'
import type { Activity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import * as completion from '../../core/completion.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { type Cell, sendTable, startDownload } from '../../core/download.ts'
import { fieldErrors, found, missing } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { studentsWhere } from '../../core/gradebook.ts'
import * as groups from '../../core/groups.ts'
import { type NoticeType, notify } from '../../core/notify.ts'
import { isCurrent, oneOf, standings } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { informations, itemsOf, type Survey, surveyOf } from './questions.ts'

/** Who has answered. In an anonymous survey nothing leads from here to an answer. */
const respondents = (ctx: Context, { id }: Pick<Activity, 'id'>) => ctx.db.selectFrom('feedback_respondents').select('user_id').where('activity_id', '=', id)

export const submitters = async (ctx: Context, activity: Pick<Activity, 'id'>): Promise<number[]> => (await respondents(ctx, activity).execute()).map((row) => row.user_id)
export const hasAnswered = async (ctx: PersonContext, activity: Activity): Promise<boolean> =>
  (await respondents(ctx, activity).where('user_id', '=', ctx.user.id).executeTakeFirst()) !== undefined
export const isAnswered = async (ctx: Context, activityId: number): Promise<boolean> =>
  (await ctx.db.selectFrom('feedback_responses').select('id').where('activity_id', '=', activityId).limit(1).executeTakeFirst()) !== undefined

// ---- Answering

/** anonymous: what the form said about names. people answer under a promise, and that is the one that holds. */
export async function send(ctx: PersonContext, activity: Activity, { anonymous, answers: given }: { anonymous: boolean; answers: z.infer<typeof answers> }) {
  return inTransaction(ctx, async (ctx) => {
    const survey = await surveyOf(ctx, activity, 'use')
    const { settings } = survey
    if (settings.is_anonymous !== anonymous) {
      fieldErrors({ answers: 'Your teacher changed whether names are recorded. Read the new note, then send your answers again.' })
    }
    const items = await itemsOf(ctx, activity.id)
    // Only the first page with a problem: what is wrong on another one would stand above this one.
    const wrong = pagesOf(items)
      .map((page) => readAnswers(page, given).errors)
      .find((errors) => Object.keys(errors).length > 0)
    if (wrong) fieldErrors(wrong)
    const { values } = readAnswers(items, given)

    // The key of this table settles a double click.
    const first = await ctx.db
      .insertInto('feedback_respondents')
      .values({ activity_id: activity.id, user_id: ctx.user.id })
      .onConflict((conflict) => conflict.doNothing())
      .returning('user_id')
      .executeTakeFirst()
    if (!first && !settings.allows_many) fieldErrors({ answers: 'You have already answered these questions.' })

    const says = items.some(({ type }) => type === 'information') ? await informations(ctx, survey) : null
    for (const { id, type, shows } of items) if (type === 'information' && says) values.set(id, says[shows])
    const feedback_response_id = await addResponse(ctx, survey)
    const rows = [...values].map(([feedback_item_id, value]) => ({ feedback_response_id, feedback_item_id, value: value === null ? null : JSON.stringify(value) }))
    if (rows.length > 0) await ctx.db.insertInto('feedback_answers').values(rows).execute()

    await completion.record(ctx, activity, ctx.user.id, 'submitted')
    if (settings.notifies_staff) await tellTeachers(ctx, survey)
    // Not before: a teacher can put something in the message that only those who answered may read.
    return { message: settings.completion_message, nextUrl: settings.next_url, showsResults: settings.shows_analysis }
  })
}

/** The number is random, so it does not show the order people answered in. The hour would show who it was, too. */
async function addResponse(ctx: PersonContext, { activity, settings }: Survey): Promise<number> {
  const submitted_at = new Date()
  if (settings.is_anonymous) submitted_at.setUTCHours(0, 0, 0, 0)
  for (;;) {
    const row = await ctx.db
      .insertInto('feedback_responses')
      .values({ activity_id: activity.id, user_id: settings.is_anonymous ? null : ctx.user.id, number: randomInt(1000, 1_000_000), submitted_at })
      .onConflict((conflict) => conflict.columns(['activity_id', 'number']).doNothing())
      .returning('id')
      .executeTakeFirst()
    if (row) return row.id
  }
}

async function tellTeachers(ctx: PersonContext, { activity, settings }: Survey): Promise<void> {
  const teachers = await ctx.db.selectFrom('enrolments').select('user_id').where('course_id', '=', activity.course_id).where('role', '=', 'teacher').where(isCurrent()).execute()
  const course = await ctx.db.selectFrom('courses').select('title').where('id', '=', activity.course_id).executeTakeFirstOrThrow()
  const title = `${settings.is_anonymous ? 'Someone' : ctx.user.name} answered "${activity.title}"`
  await notify(
    ctx,
    teachers.map((row) => row.user_id),
    {
      type: sent.key,
      title,
      url: `/activities/${activity.id}/feedback/responses`,
      courseId: activity.course_id,
      ...(settings.is_anonymous ? {} : { senderId: ctx.user.id }),
      mail: { lines: [title, `Course: ${course.title}`], button: 'Open the responses' },
      data: { activityId: activity.id },
    },
  )
}

export const sent: NoticeType = {
  key: 'feedback.sent',
  group: 'Feedback',
  label: 'Answers to a feedback form',
  staff: true,
  async still(ctx, userIds, data) {
    const activity = await ctx.db
      .selectFrom('activities')
      .select('course_id')
      .where('id', '=', data.activityId as number)
      .where('deleted_at', 'is', null)
      .executeTakeFirst()
    if (!activity) return []
    const standing = await standings(ctx, [activity.course_id], userIds)
    return userIds.filter((id) => standing(activity.course_id, id).marks)
  },
}

// ---- Reading. Everybody who reads here is staff, except a student who may see the results.

type Where = Expression<SqlBool>

/** For .where() on 'feedback_responses': those this member of staff may read. A student who may see the results sees all of them. */
export async function readable(ctx: PersonContext, { activity }: Survey, staff: boolean, groupId: number | null = null): Promise<Where> {
  return sql<SqlBool>`(feedback_responses.activity_id = ${activity.id} and ${staff ? await groups.limit(ctx, activity, 'feedback_responses.user_id', groupId) : sql`true`})`
}

/** Nobody can tell which group an anonymous answer came from, so an assistant with groups of their own reads none. */
export const isClosed = async (ctx: PersonContext, { activity, settings }: Survey): Promise<boolean> =>
  settings.is_anonymous && (await groups.visibleGroups(ctx, activity)) !== null

export const countOf = async (ctx: Context, where: Where): Promise<number> =>
  (await ctx.db.selectFrom('feedback_responses').select(sql<number>`count(*)`.as('count')).where(where).executeTakeFirstOrThrow()).count

/** What a response holds: the questions, and the information between them. */
const recorded = (items: Item[]): Item[] => items.filter(({ type }) => isAsked(type) || type === 'information')

/** A stored answer as people read it. Null: no answer. */
export function textOf({ choices }: Pick<Item, 'choices'>, value: Value): string | null {
  if (!Array.isArray(value)) return value === null ? null : String(value)
  return choices.flatMap(({ id, text }) => (value.includes(id) ? text : [])).join(', ') || null
}

type Found = { id: number; number: number; user_id: number | null; name: string | null; submitted_at: Date }

/** `place` stands in for a name, because the number says nothing to people. It is where the response stands among all that this person may read. */
const nameOf = ({ user_id, name }: Found, place: number): string => (user_id === null ? `Anonymous entry (${place})` : (name ?? ''))
/** Not for an anonymous one: beside a list of who was here that day, it tells whose it is. */
const dateOf = ({ user_id, submitted_at }: Found): Date | null => (user_id === null ? null : submitted_at)

const responses = (ctx: Context, where: Where) =>
  ctx.db
    .selectFrom('feedback_responses')
    .leftJoin('users', 'users.id', 'feedback_responses.user_id')
    .select(['feedback_responses.id', 'number', 'user_id', 'users.name', 'submitted_at'])
    .where(where)
    .orderBy('number')

/** The answers of these responses: (response, item) => what is stored. */
async function answersOf(ctx: Context, found: Found[]): Promise<(response: Found, item: Item) => Value> {
  const rows = await ctx.db
    .selectFrom('feedback_answers')
    .select(['feedback_response_id', 'feedback_item_id', 'value'])
    .where('feedback_response_id', '=', oneOf(found.map(({ id }) => id)))
    .execute()
  const all = new Map(rows.map((row) => [`${row.feedback_response_id} ${row.feedback_item_id}`, row.value as Value]))
  return (response, item) => all.get(`${response.id} ${item.id}`) ?? null
}

const inOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
const titleOf = ({ label, prompt }: Item): string => label || inOneLine(prompt)
function cut(text: string, most: number): string {
  const signs = [...text]
  return signs.length > most ? `${signs.slice(0, most).join('').trimEnd()}...` : text
}

export const perPage = 30

/** One page of the table. An id never goes out: ids follow the order in which people answered. */
export async function list(ctx: PersonContext, { activity }: Survey, where: Where, page: number) {
  const from = (page - 1) * perPage
  const [total, rows, all] = await Promise.all([countOf(ctx, where), responses(ctx, where).limit(perPage).offset(from).execute(), itemsOf(ctx, activity.id)])
  const items = recorded(all)
  const answer = await answersOf(ctx, rows)
  return {
    total,
    heads: items.map((item) => ({ id: item.id, title: cut(titleOf(item), 60) })),
    rows: rows.map((row, i) => ({
      number: row.number,
      name: nameOf(row, from + i + 1),
      date: dateOf(row),
      texts: items.map((item) => {
        const text = textOf(item, answer(row, item))
        return text === null ? null : cut(text, 80)
      }),
    })),
  }
}

/** Students who have not answered. Nobody may ask this of an anonymous survey. */
export async function waiting(ctx: PersonContext, { activity, settings }: Survey, page: number) {
  if (settings.is_anonymous) missing()
  const course = await ctx.db.selectFrom('courses').selectAll().where('id', '=', activity.course_id).executeTakeFirstOrThrow()
  const people = ctx.db
    .selectFrom('users')
    .where(await studentsWhere(ctx, course, 'users.id'))
    .where(await groups.limit(ctx, activity, 'users.id'))
    .where('users.id', 'not in', respondents(ctx, activity))
  const [{ total }, rows] = await Promise.all([
    people.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow(),
    people
      .select(['id', 'name', 'avatar_file_id'])
      .orderBy('name')
      .orderBy('id')
      .limit(perPage)
      .offset((page - 1) * perPage)
      .execute(),
  ])
  return { total, rows: rows.map(({ id, name, avatar_file_id }) => ({ id, name, picture: avatar_file_id === null ? null : files.url({ id: avatar_file_id }) })) }
}

/** One response, with the numbers of the ones beside it. */
export async function show(ctx: PersonContext, { activity, settings }: Survey, where: Where, number: number) {
  const row = found(await responses(ctx, where).where('number', '=', number).executeTakeFirst())
  const beside = await ctx.db
    .selectFrom('feedback_responses')
    .select([
      sql<number>`count(*) filter (where number <= ${number})`.as('place'),
      sql<number | null>`max(number) filter (where number < ${number})`.as('before'),
      sql<number | null>`min(number) filter (where number > ${number})`.as('after'),
    ])
    .where(where)
    .executeTakeFirstOrThrow()
  const answer = await answersOf(ctx, [row])
  return {
    name: nameOf(row, beside.place),
    date: dateOf(row),
    before: beside.before,
    after: beside.after,
    /** Who wrote it cannot answer again after it is deleted, because nobody can say who that is. */
    staysAnswered: settings.is_anonymous && !settings.allows_many && (beside.before !== null || beside.after !== null),
    answers: recorded(await itemsOf(ctx, activity.id)).map((item) => ({ id: item.id, prompt: item.prompt, text: textOf(item, answer(row, item)) })),
  }
}

/** Every response as a file that spreadsheets open. */
export async function download(ctx: PersonContext, { activity }: Survey, where: Where, reply: FastifyReply): Promise<FastifyReply> {
  await startDownload(ctx, 'feedback_responses.downloaded', { subject: ['activity', activity.id], courseId: activity.course_id })
  const items = recorded(await itemsOf(ctx, activity.id))
  const all = await responses(ctx, where).execute()
  const answer = await answersOf(ctx, all)
  const rows = await Promise.all(
    all.map(
      async (row, i): Promise<Cell[]> => [
        nameOf(row, i + 1),
        await time.show(ctx, dateOf(row)),
        ...items.map((item) => {
          const value = answer(row, item)
          return typeof value === 'number' ? value : textOf(item, value)
        }),
      ],
    ),
  )
  return sendTable(reply, 'csv', `${activity.title} responses`, ['Name', 'Date', ...items.map(titleOf)], rows)
}

// ---- Deleting

/** Somebody whose last response goes may answer again. Whose an anonymous one was nobody knows, so there it takes until none is left. */
export async function remove(ctx: PersonContext, { activity }: Survey, where: Where, number: number): Promise<void> {
  const { id, user_id } = found(await responses(ctx, where).where('number', '=', number).executeTakeFirst())
  await ctx.db.deleteFrom('feedback_answers').where('feedback_response_id', '=', id).execute()
  await ctx.db.deleteFrom('feedback_responses').where('id', '=', id).execute()
  await audit(ctx, 'feedback.response_deleted', { subject: ['activity', activity.id], courseId: activity.course_id, data: { number } })

  const left = await ctx.db
    .selectFrom('feedback_responses')
    .select('id')
    .where('activity_id', '=', activity.id)
    .$if(user_id !== null, (query) => query.where('user_id', '=', user_id))
    .limit(1)
    .executeTakeFirst()
  if (left) return
  const free = await ctx.db
    .deleteFrom('feedback_respondents')
    .where('activity_id', '=', activity.id)
    .$if(user_id !== null, (query) => query.where('user_id', '=', user_id as number))
    .returning('user_id')
    .execute()
  if (activity.completion_rule === 'submitted')
    await completion.forget(
      ctx,
      activity,
      free.map((row) => row.user_id),
    )
}

export async function clear(ctx: Context, { id }: Pick<Activity, 'id'>): Promise<void> {
  await sql`delete from feedback_answers using feedback_responses r where r.id = feedback_response_id and r.activity_id = ${id}`.execute(ctx.db)
  await ctx.db.deleteFrom('feedback_responses').where('activity_id', '=', id).execute()
  await ctx.db.deleteFrom('feedback_respondents').where('activity_id', '=', id).execute()
}

/** What one person answered under their own name. An anonymous answer cannot be found again, not even for who wrote it. */
export async function ownData(ctx: Context, userId: number): Promise<Record<string, unknown>> {
  const rows = await ctx.db
    .selectFrom('feedback_responses')
    .innerJoin('activities', 'activities.id', 'feedback_responses.activity_id')
    .select(['feedback_responses.id', 'activities.title', 'submitted_at'])
    .where('user_id', '=', userId)
    .orderBy('feedback_responses.id')
    .execute()
  const answers = await ctx.db
    .selectFrom('feedback_answers')
    .innerJoin('feedback_items', 'feedback_items.id', 'feedback_item_id')
    .select(['feedback_response_id', 'prompt', 'options', 'value'])
    .where('feedback_response_id', '=', oneOf(rows.map(({ id }) => id)))
    .orderBy('position')
    .orderBy('feedback_items.id')
    .execute()
  const byResponse = Map.groupBy(answers, (answer) => answer.feedback_response_id)
  return {
    feedback_answers: rows.map(({ id, title, submitted_at }) => ({
      feedback: title,
      submitted_at,
      answers: (byResponse.get(id) ?? []).map(({ prompt, options, value }) => ({
        question: prompt,
        answer: textOf({ choices: (options as Partial<Item> | null)?.choices ?? [] }, value as Value),
      })),
    })),
  }
}
