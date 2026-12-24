import { TRPCError } from '@trpc/server'
import { hash } from 'bcryptjs'
import type { Insertable } from 'kysely'
import {
  bandsOf,
  inUnits,
  partsOfAttempt,
  type QuizSettings,
  quizDefaults,
  quizSettings,
  type ReviewGrid,
  type ReviewTime,
  reviewDefaults,
  secondsIn,
  units,
} from '../../../shared/quizzes.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { FieldErrors, fieldErrors } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import * as gradebook from '../../core/gradebook.ts'
import type { DB } from '../../db/types.ts'
import { isYes, activity as rights } from '../../rights/index.ts'
import { erase, retime } from './attempts.ts'
import { copyContents } from './copy.ts'
import { rescore } from './grading.ts'
import { quizOf } from './rows.ts'

const bandsIn = (ctx: Context, activityId: number) =>
  ctx.db.selectFrom('quiz_feedback_bands').select(['min_percent', 'text']).where('activity_id', '=', activityId).orderBy('min_percent', 'desc').orderBy('id').execute()

async function load(ctx: Context, activity: Activity): Promise<QuizSettings> {
  const [quiz, item, bands] = await Promise.all([quizOf(ctx, activity.id), gradebook.findColumn(ctx, activity.id), bandsIn(ctx, activity.id)])
  const [limit, limitUnit] = quiz.time_limit_minutes === null ? [null, quizDefaults.time_limit_unit] : inUnits(quiz.time_limit_minutes * units.minutes)
  const [grace, graceUnit] = inUnits(quiz.grace_seconds ?? units.days)
  const [first, firstUnit] = quiz.delay_first_seconds === null ? [null, quizDefaults.delay_first_unit] : inUnits(quiz.delay_first_seconds)
  const [later, laterUnit] = quiz.delay_later_seconds === null ? [null, quizDefaults.delay_later_unit] : inUnits(quiz.delay_later_seconds)
  const rows = Math.max(quizDefaults.band_texts.length, bands.length)
  const review = Object.fromEntries(Object.entries(reviewDefaults).map(([when, parts]) => [when, { ...parts, ...quiz.review?.[when as ReviewTime] }])) as ReviewGrid

  return {
    time_limit: limit,
    time_limit_unit: limitUnit,
    time_expiry_action: quiz.time_expiry_action,
    grace,
    grace_unit: graceUnit,
    max_attempts: quiz.max_attempts,
    grading_method: quiz.grading_method,
    max_points: item?.max_points ?? quizDefaults.max_points,
    pass_points: item?.pass_points ?? null,
    questions_per_page: quiz.questions_per_page,
    navigation: quiz.navigation,
    shuffle_within: quiz.shuffle_within,
    behaviour: quiz.behaviour,
    builds_on_last: quiz.builds_on_last,
    review,
    show_user_picture: quiz.show_user_picture as QuizSettings['show_user_picture'],
    decimals_grade: quiz.decimals_grade,
    decimals_marks: quiz.decimals_marks,
    password: '',
    remove_password: false,
    has_password: quiz.password !== null,
    delay_first: first,
    delay_first_unit: firstUnit,
    delay_later: later,
    delay_later_unit: laterUnit,
    band_texts: Array.from({ length: rows }, (_, row) => bands[row]?.text ?? ''),
    // The lowest band always ends at 0%, so it has no field.
    band_bounds: Array.from({ length: rows - 1 }, (_, row) => (row < bands.length - 1 ? `${bands[row]?.min_percent}%` : '')),
  }
}

/** Nothing of an attempt can show in a column that hides the attempt itself, except marks and the overall message. */
const cleanGrid = (grid: ReviewGrid): ReviewGrid =>
  Object.fromEntries(
    Object.entries(grid).map(([when, shown]) => [when, shown.attempt ? shown : { ...shown, ...Object.fromEntries(partsOfAttempt.map((part) => [part, false])) }]),
  ) as ReviewGrid

async function save(ctx: Context, activity: Activity, settings: QuizSettings): Promise<void> {
  const { db } = ctx
  const before = await db.selectFrom('quizzes').select(['grading_method', 'password']).where('activity_id', '=', activity.id).executeTakeFirst()
  const now = new Date()
  const limit = secondsIn(settings, 'time_limit')
  const row = {
    time_limit_minutes: limit === null ? null : limit / units.minutes,
    time_expiry_action: settings.time_expiry_action,
    grace_seconds: settings.time_expiry_action === 'grace' ? secondsIn(settings, 'grace') : null,
    max_attempts: settings.max_attempts,
    grading_method: settings.grading_method,
    questions_per_page: settings.questions_per_page,
    navigation: settings.navigation,
    shuffle_within: settings.shuffle_within,
    behaviour: settings.behaviour,
    builds_on_last: settings.builds_on_last,
    review: JSON.stringify(cleanGrid(settings.review)),
    show_user_picture: settings.show_user_picture,
    decimals_grade: settings.decimals_grade,
    decimals_marks: settings.decimals_marks,
    delay_first_seconds: secondsIn(settings, 'delay_first'),
    delay_later_seconds: secondsIn(settings, 'delay_later'),
    // It stays until it is replaced or removed.
    password: settings.remove_password ? null : settings.password !== '' ? await hash(settings.password, 12) : (before?.password ?? null),
    updated_at: now,
  } satisfies Partial<Insertable<DB['quizzes']>>
  await db
    .insertInto('quizzes')
    .values({ ...row, activity_id: activity.id, created_at: now })
    .onConflict((conflict) => conflict.column('activity_id').doUpdateSet(row))
    .execute()
  // Questions need a section to stand in.
  if (!before) await db.insertInto('quiz_sections').values({ activity_id: activity.id, position: 1, created_at: now, updated_at: now }).execute()

  await db.deleteFrom('quiz_feedback_bands').where('activity_id', '=', activity.id).execute()
  const { bands } = bandsOf(settings)
  if (bands.length > 0) {
    await db
      .insertInto('quiz_feedback_bands')
      .values(bands.map((band) => ({ ...band, activity_id: activity.id, created_at: now, updated_at: now })))
      .execute()
  }

  // The dates or the time limit may be new. Before the grades: handing in locks the attempt first and the grade after it.
  if (before) await retime(ctx, activity)

  const { max_points, pass_points } = settings
  await inSettings(async () => gradebook.updateItem(ctx, await gradebook.itemFor(ctx, activity), { max_points, pass_points }))
  if (before && before.grading_method !== settings.grading_method) await rescore(ctx, activity)
}

/** The gradebook names its own fields; the form has them under `settings`. */
async function inSettings<Value>(work: () => Promise<Value>): Promise<Value> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof TRPCError && error.cause instanceof FieldErrors)) throw error
    return fieldErrors(Object.fromEntries(Object.entries(error.cause.fields).map(([name, message]) => [`settings.${name}`, message])))
  }
}

export const quizType = defineActivityType<QuizSettings>({
  key: 'quiz',
  label: 'Quiz',
  description: 'Questions that mark themselves, with essays marked by staff.',
  icon: 'question-mark-circle',
  category: 'assessment',
  graded: true,
  defaults: quizDefaults,
  settings: quizSettings,
  load,
  save,
  completionRules: ['none', 'manual', 'submitted', 'passed'],
  dateLabels: { opens_at: 'Open the quiz', due_at: 'Due date', closes_at: 'Close the quiz' },
  // Its page says when it opens and closes.
  readsEarly: true,
  async staffLinks(activity, ctx) {
    const at = `/activities/${activity.id}`
    const results = { label: 'Results', url: `${at}/reports` }
    if (!isYes(await rights.update(ctx, activity))) return [results]
    return [{ label: 'Questions', url: `${at}/questions` }, results, { label: 'Overrides', url: `${at}/overrides` }]
  },
  async submitters(ctx, { id }) {
    const rows = await ctx.db.selectFrom('quiz_attempts').select('user_id').distinct().where('activity_id', '=', id).where('status', 'in', ['submitted', 'graded']).execute()
    return rows.map((row) => row.user_id)
  },
  async duplicate(ctx, from, to) {
    for (const file of await files.of(ctx, 'activity', from.id, 'content')) await files.copy(ctx, file, ['activity', to.id])
    await save(ctx, to, await load(ctx, from))
    // Stored scrambled, so the form never holds it.
    const { password } = await quizOf(ctx, from.id)
    await ctx.db.updateTable('quizzes').set({ password }).where('activity_id', '=', to.id).execute()
    await copyContents(ctx, from, to)
  },
  /** Personal overrides go with the attempts; those of groups stay. */
  async reset(ctx, { id }) {
    const attempts = await ctx.db.selectFrom('quiz_attempts').select('id').where('activity_id', '=', id).execute()
    await erase(
      ctx,
      attempts.map((attempt) => attempt.id),
    )
    await ctx.db.deleteFrom('quiz_overrides').where('activity_id', '=', id).where('user_id', 'is not', null).execute()
  },
  /** The gradebook asks for it after a new maximum and after a typed mark was cleared. */
  rescore,
})
