import type { FastifyReply } from 'fastify'
import { type RawBuilder, type SqlBool, sql } from 'kysely'
import { renderMarkdown } from '../../../shared/markdown.ts'
import { type Question, questionTypes, type Response, squish } from '../../../shared/questions.ts'
import { type AttemptFilter, attemptState, attemptStates, duration, type QuestionState, type ResponsePart, responseParts, secondsBetween } from '../../../shared/quizzes.ts'
import { showTime } from '../../../shared/time.ts'
import type { Activity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import * as completion from '../../core/completion.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { type Cell, sendTable, startDownload } from '../../core/download.ts'
import { files } from '../../core/files.ts'
import * as gradebook from '../../core/gradebook.ts'
import { choices, groupMode, limit } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { canTeach, isYes, activity as rights } from '../../rights/index.ts'
import { describe, type Key, rightAnswer } from '../questions/engine.ts'
import { erase } from './attempts.ts'
import { slotsOf } from './draw.ts'
import { recordScore } from './grading.ts'
import { courseOf, markDecimals, type Quiz, quizOf, shareOf, sums } from './rows.ts'

/** The pages under Results. Callers ask for the right first; here nobody gets to see people outside their groups. */

/** The questions of a quiz that carry a number. slot: the place in the quiz, by which answers find their question. type: null for a random one. */
export type Numbered = { slot: number; number: number; name: string; max: number; type: string | null }

export async function numbered(ctx: Context, activityId: number): Promise<Numbered[]> {
  const slots = (await slotsOf(ctx, activityId)).filter((slot) => slot.type !== 'description')
  return slots.map((slot, index) => ({
    slot: slot.position,
    number: index + 1,
    name: slot.name ?? 'Random question',
    max: slot.mark,
    type: slot.question_id === null ? null : slot.type,
  }))
}

export const typeLabel = (type: string | null): string => (type === null ? 'Random question' : questionTypes[type as Question['type']].label)

/** What the top of every report and of the overrides needs. */
export async function frame(ctx: Context, activity: Activity) {
  const course = await courseOf(ctx, activity)
  const mode = groupMode(activity, course)
  const [quiz, item, groups, questions, canChange, teaches] = await Promise.all([
    quizOf(ctx, activity.id),
    gradebook.findColumn(ctx, activity.id),
    choices(ctx, activity),
    numbered(ctx, activity.id),
    rights.update(ctx, activity).then(isYes),
    canTeach(ctx, course),
  ])
  return {
    title: activity.title,
    /** The menu above a list of people. everyone: without a choice it is not only about their own groups. */
    groups: mode === 'none' ? null : { mode, choices: groups.map(({ id, name }) => ({ id, name })), everyone: teaches || mode === 'visible' },
    maximum: item?.max_points ?? 0,
    method: quiz.grading_method,
    decimals: { grade: quiz.decimals_grade, marks: markDecimals(quiz) },
    questions,
    canChange,
  }
}

/** The group of an address, or null for everybody the reader may see: a group that is gone is no choice any more. */
export const chosenGroup = async (ctx: Context, activity: Activity, group: number | null): Promise<number | null> =>
  group !== null && (await choices(ctx, activity)).some((one) => one.id === group) ? group : null

/** For .where() on 'quiz_attempts': those of this quiz that the reader may see. A group they cannot choose is a 404. */
export const reachable = async (ctx: Context, activity: Activity, group: number | null = null) =>
  sql<SqlBool>`(quiz_attempts.activity_id = ${activity.id} and ${await limit(ctx, activity, 'quiz_attempts.user_id', group)})`

// ---- Grades and Responses: people and their attempts

/** The part of the marks an attempt earned, to sort by. */
const earnedShare = (attemptId: string) =>
  sql<number>`coalesce((select sum(points) / nullif(sum(max_points), 0) from quiz_answers where quiz_attempt_id = ${sql.ref(attemptId)}), -1)`
/** Without its accent. */
const initial = (word: RawBuilder<unknown>) => sql<string>`upper(left(normalize(${word}, NFD), 1))`

/** The attempt that the grade of a person comes from, as resultOf() picks it. */
function countedAttempt(activityId: number, method: Exclude<Quiz['grading_method'], 'average'>) {
  const { which, order } = {
    // The first one counts even while an essay in it waits for a mark.
    first: { which: sql`own.status <> 'in_progress'`, order: sql`own.number` },
    latest: { which: sql`own.status = 'graded'`, order: sql`own.number desc` },
    highest: { which: sql`own.status = 'graded'`, order: sql`${earnedShare('own.id')} desc, own.number` },
  }[method]
  return sql`(select own.id from quiz_attempts own where own.activity_id = ${activityId} and own.user_id = users.id and ${which} order by ${order} limit 1)`
}

/** One row for each attempt, and one for a person without any when the filter asks for them. */
async function people(ctx: Context, activity: Activity, quiz: Quiz, { who, state, counted, first, last, group }: AttemptFilter) {
  const now = new Date()
  const inState = {
    '': sql`true`,
    finished: sql`a.status in ('submitted', 'graded')`,
    in_progress: sql`(a.status = 'in_progress' and (a.expires_at is null or a.expires_at > ${now}))`,
    overdue: sql`(a.status = 'in_progress' and a.expires_at <= ${now})`,
    abandoned: sql`a.status = 'abandoned'`,
  }[state]
  const attempted = sql<SqlBool>`(a.id is not null and ${inState})`
  const having = {
    with: attempted,
    without: sql<SqlBool>`a.id is null`,
    either: state === '' ? sql<SqlBool>`true` : sql<SqlBool>`(a.id is null or ${inState})`,
    all: attempted,
  }[who]

  let query = ctx.db
    .selectFrom('users')
    .leftJoin('quiz_attempts as a', (join) => join.onRef('a.user_id', '=', 'users.id').on('a.activity_id', '=', activity.id))
    .where(having)
    .where(await limit(ctx, activity, 'users.id', await chosenGroup(ctx, activity, group)))
  if (who !== 'all') query = query.where(await gradebook.studentsWhere(ctx, await courseOf(ctx, activity), 'users.id'))
  if (first !== '') query = query.where(sql<SqlBool>`${initial(sql`trim(users.name)`)} = ${first}`)
  if (last !== '') query = query.where(sql<SqlBool>`${initial(sql`regexp_replace(trim(users.name), '^.* ', '')`)} = ${last}`)
  if (counted && quiz.grading_method !== 'average') query = query.where(sql<SqlBool>`(a.id is null or a.id = ${countedAttempt(activity.id, quiz.grading_method)})`)
  return query
}

type People = Awaited<ReturnType<typeof people>>

/** The rows of a page, or all of them for a download. */
function rowsOf(query: People, { sort, dir }: AttemptFilter, part?: { limit: number; offset: number }) {
  const by = { name: sql`users.name`, email: sql`users.email`, started: sql`a.started_at`, completed: sql`a.submitted_at`, grade: earnedShare('a.id') }[sort]
  const rows = query
    .select(['users.id', 'users.name', 'users.email', 'users.avatar_file_id', 'a.id as attempt_id', 'a.number', 'a.status', 'a.started_at', 'a.submitted_at', 'a.expires_at'])
    .select([sums('a.id').earned.as('earned'), sums('a.id').possible.as('possible')])
    // An empty time counts as the earliest.
    .orderBy(by, (order) => (dir === 'desc' ? order.desc().nullsLast() : order.asc().nullsFirst()))
    .orderBy('users.id')
    .orderBy('a.number')
  return (part ? rows.limit(part.limit).offset(part.offset) : rows).execute()
}

type Row = Awaited<ReturnType<typeof rowsOf>>[number]

const personOf = ({ id, name, email, avatar_file_id }: Row) => ({ id, name, email, picture: avatar_file_id === null ? null : files.url({ id: avatar_file_id }) })

function attemptOf(row: Row, maximum: number) {
  const { attempt_id, number, status, started_at } = row
  if (attempt_id === null || status === null || started_at === null || number === null) return null
  const share = shareOf({ status, earned: row.earned, possible: row.possible })
  return {
    id: attempt_id,
    number,
    state: attemptState({ status, expires_at: row.expires_at }),
    /** Something in it has no mark yet. */
    waits: status === 'submitted',
    started_at,
    submitted_at: row.submitted_at,
    seconds: secondsBetween(started_at, row.submitted_at),
    grade: share === null ? null : share * maximum,
  }
}

/** One page of people with their attempts, and the questions the columns are about. */
async function table(ctx: Context, activity: Activity, filter: AttemptFilter, size: number, page: number) {
  const quiz = await quizOf(ctx, activity.id)
  const query = await people(ctx, activity, quiz, filter)
  const [{ total }, questions, item] = await Promise.all([
    query.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow(),
    numbered(ctx, activity.id),
    gradebook.findColumn(ctx, activity.id),
  ])
  const at = Math.min(page, Math.max(1, Math.ceil(total / size)))
  const rows = await rowsOf(query, filter, { limit: size, offset: (at - 1) * size })
  return { query, questions, maximum: item?.max_points ?? 0, rows, total, page: at }
}

function byPlace<One extends { quiz_attempt_id: number; slot: number | null }>(answers: One[]): (row: Row, slot: number) => One | null {
  const places = new Map(answers.map((answer) => [`${answer.quiz_attempt_id} ${answer.slot}`, answer]))
  return (row, slot) => places.get(`${row.attempt_id} ${slot}`) ?? null
}

/** The marks of finished attempts, by attempt and place in the quiz. */
async function marksOf(ctx: Context, rows: Row[]) {
  const ids = rows.flatMap((row) => (row.attempt_id !== null && (row.status === 'submitted' || row.status === 'graded') ? [row.attempt_id] : []))
  return byPlace(await ctx.db.selectFrom('quiz_answers').select(['id', 'quiz_attempt_id', 'slot', 'points', 'state']).where('quiz_attempt_id', '=', oneOf(ids)).execute())
}

/** Results > Grades. */
export async function grades(ctx: Context, activity: Activity, filter: AttemptFilter, size: number, at: number) {
  const { query, questions, maximum, rows, total, page } = await table(ctx, activity, filter, size, at)
  const answer = await marksOf(ctx, rows)
  return {
    total,
    page,
    rows: rows.map((row) => ({
      person: personOf(row),
      attempt: attemptOf(row, maximum),
      /** In the order of the questions. Null: no mark to show. */
      marks: questions.map(({ slot }) => {
        const one = answer(row, slot)
        return one && { id: one.id, points: one.points, state: (one.state ?? 'answered') as QuestionState }
      }),
    })),
    average: await average(ctx, query, questions, maximum),
  }
}

/** Over every marked attempt in the filter, not only this page. */
async function average(ctx: Context, query: People, questions: Numbered[], maximum: number) {
  const marked = query.where('a.status', '=', 'graded')
  const [attempts, slots] = await Promise.all([
    marked.select([sums('a.id').earned.as('earned'), sums('a.id').possible.as('possible')]).execute(),
    ctx.db
      .selectFrom('quiz_answers')
      .select(['slot', sql<number | null>`avg(points)`.as('average')])
      .where('quiz_attempt_id', 'in', marked.select('a.id').$castTo<{ id: number }>())
      .groupBy('slot')
      .execute(),
  ])
  const shares = attempts.map(({ earned, possible }) => shareOf({ status: 'graded', earned, possible })).filter((share) => share !== null)
  if (shares.length === 0) return null
  const bySlot = new Map(slots.map((row) => [row.slot, row.average]))
  // Attempts in each tenth of the maximum. Full marks belong to the last one.
  const ranges = new Array<number>(10).fill(0)
  for (const share of shares) {
    const range = Math.max(0, Math.min(9, Math.floor(Number((share * 10).toFixed(6)))))
    ranges[range] = (ranges[range] ?? 0) + 1
  }
  return {
    count: shares.length,
    grade: (shares.reduce((sum, share) => sum + share, 0) / shares.length) * maximum,
    questions: questions.map(({ slot }) => bySlot.get(slot) ?? null),
    ranges,
  }
}

type Said = { quiz_attempt_id: number; slot: number | null; question: Question; answer_key: Key | null; response: Response | null }
const says: Record<ResponsePart, (answer: Said) => string> = {
  text: ({ question }) => plainText(question.prompt),
  response: ({ question, response }) => describe(question, response),
  right: ({ question, answer_key }) => rightAnswer(question, answer_key),
}

/** What everybody answered, side by side. */
async function cellsOf(ctx: Context, rows: Row[], questions: Numbered[], parts: ResponsePart[]): Promise<(row: Row) => string[]> {
  const ids = rows.flatMap((row) => row.attempt_id ?? [])
  const answers = await ctx.db
    .selectFrom('quiz_answers')
    .select(['quiz_attempt_id', 'slot', 'question', 'answer_key', 'response'])
    .where('quiz_attempt_id', '=', oneOf(ids))
    .execute()
  const answer = byPlace(answers as Said[])
  return (row) =>
    questions.flatMap(({ slot }) => {
      const one = answer(row, slot)
      return parts.map((part) => (one ? says[part](one) : ''))
    })
}

const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }
const plainText = (markdown: string): string =>
  squish(
    renderMarkdown(markdown)
      .replace(/<[^>]*>/g, ' ')
      .replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => entities[name] ?? ''),
  )

const mostShown = 300

/** Results > Responses. */
export async function responses(ctx: Context, activity: Activity, filter: AttemptFilter, parts: ResponsePart[], size: number, at: number) {
  const { questions, maximum, rows, total, page } = await table(ctx, activity, filter, size, at)
  const cells = await cellsOf(ctx, rows, questions, parts)
  return {
    total,
    page,
    rows: rows.map((row) => ({
      person: personOf(row),
      attempt: attemptOf(row, maximum),
      cells: cells(row).map((text) => (text.length > mostShown ? `${text.slice(0, mostShown).trimEnd()}...` : text)),
    })),
  }
}

const rounded = (value: number, decimals: number): number => Number(value.toFixed(decimals))

/** Grades, or Responses with these parts, as a file with everybody in the filter. */
export async function download(ctx: PersonContext, reply: FastifyReply, activity: Activity, format: string, filter: AttemptFilter, parts: ResponsePart[] | null) {
  await startDownload(ctx, 'attempts.downloaded', { subject: ['activity', activity.id], courseId: activity.course_id })
  const [quiz, questions, item, zone, clock] = await Promise.all([
    quizOf(ctx, activity.id),
    numbered(ctx, activity.id),
    gradebook.findColumn(ctx, activity.id),
    time.zoneOf(ctx),
    time.clockOf(ctx),
  ])
  const maximum = item?.max_points ?? 0
  const decimals = markDecimals(quiz)
  const rows = await rowsOf(await people(ctx, activity, quiz, filter), filter)

  let headings: string[]
  let cells: (row: Row) => Cell[]
  if (parts) {
    headings = questions.flatMap(({ number }) => parts.map((part) => `${responseParts[part]} ${number}`))
    cells = await cellsOf(ctx, rows, questions, parts)
  } else {
    const mark = await marksOf(ctx, rows)
    headings = questions.map(({ number, max }) => `Q. ${number} /${rounded(max, decimals)}`)
    cells = (row) =>
      questions.map(({ slot }) => {
        const one = mark(row, slot)
        return one === null ? '' : one.points === null ? 'Requires grading' : rounded(one.points, decimals)
      })
  }
  const at = (moment: Date | null | undefined) => (moment ? showTime(moment, zone, clock) : '')

  return sendTable(
    reply,
    format,
    `${activity.title} ${parts ? 'Responses' : 'Grades'}`,
    ['Name', 'Email address', 'State', 'Started on', 'Completed on', 'Time taken', `Grade out of ${maximum}`, ...headings],
    rows.map((row) => {
      const attempt = attemptOf(row, maximum)
      return [
        row.name,
        row.email,
        attempt ? attemptStates[attempt.state] : '',
        at(attempt?.started_at),
        at(attempt?.submitted_at),
        attempt?.seconds == null ? '' : duration(attempt.seconds),
        attempt?.grade == null ? null : rounded(attempt.grade, quiz.decimals_grade),
        ...cells(row),
      ]
    }),
  )
}

// ---- Deleting attempts

/** Deletes these attempts, as far as the reader reaches them, and says how many there were. The grades follow from the attempts that are left. */
export async function deleteAttempts(ctx: PersonContext, activity: Activity, ids: number[]): Promise<number> {
  return inTransaction(ctx, async (ctx) => {
    const chosen = await ctx.db
      .selectFrom('quiz_attempts')
      .select(['id', 'user_id', 'number'])
      .where(await reachable(ctx, activity))
      .where('id', '=', oneOf(ids))
      .orderBy('id')
      .forUpdate()
      .execute()
    await erase(
      ctx,
      chosen.map((attempt) => attempt.id),
    )
    for (const { user_id, number } of chosen) await audit(ctx, 'attempt.deleted', { subject: ['activity', activity.id], courseId: activity.course_id, data: { user_id, number } })

    const students = [...new Set(chosen.map((attempt) => attempt.user_id))]
    for (const userId of students) await recordScore(ctx, activity, userId, { clear: true })
    if (activity.completion_rule === 'submitted' && students.length > 0) {
      const left = await ctx.db
        .selectFrom('quiz_attempts')
        .select('user_id')
        .distinct()
        .where('activity_id', '=', activity.id)
        .where('user_id', '=', oneOf(students))
        .where('status', 'in', ['submitted', 'graded'])
        .execute()
      const still = new Set(left.map((row) => row.user_id))
      await completion.forget(
        ctx,
        activity,
        students.filter((id) => !still.has(id)),
      )
    }
    return chosen.length
  })
}
