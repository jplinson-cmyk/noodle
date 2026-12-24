import { type Context, once } from '../core/context.ts'
import { reaches } from '../core/groups.ts'
import { datesOf, learnsWithin, marksIn, within } from './activity.ts'
import { type Answer, knownIf } from './answer.ts'
import { findActivity, findCourse, finder, isFuture, isPast, me, minutesAgo, type Row } from './facts.ts'

type AttemptRow = Row<'quiz_attempts', 'activity_id' | 'user_id' | 'status' | 'expires_at' | 'submitted_at'>

export const reviewParts = ['attempt', 'correct', 'marks', 'specific', 'general', 'answer', 'overall'] as const
export type ReviewPart = (typeof reviewParts)[number]
/** How long after handing in the "immediately after" column counts. */
const momentMinutes = 2
const defaultGraceSeconds = 86_400

const findQuiz = finder('quiz', (ctx, ids) =>
  ctx.db.selectFrom('quizzes').select(['activity_id as id', 'time_expiry_action', 'grace_seconds', 'review']).where('activity_id', 'in', ids).execute(),
)

const owns = async (ctx: Context, attempt: AttemptRow): Promise<boolean> => attempt.user_id === me(ctx) && (await learnsWithin(ctx, attempt.activity_id))

/** Staff who may see this student's work: in separate groups an assistant only reaches their own groups. */
async function marks(ctx: Context, attempt: AttemptRow): Promise<boolean> {
  const activity = await findActivity(ctx, attempt.activity_id)
  return activity !== undefined && (await marksIn(ctx, activity.id)) && (await reaches(ctx, activity, attempt.user_id))
}

/** When answering stops: the attempt's own limit, or sooner if the quiz or the course now closes earlier. Null means never. */
export async function endsAt(ctx: Context, attempt: AttemptRow): Promise<Date | null> {
  const activity = await findActivity(ctx, attempt.activity_id)
  if (!activity) return attempt.expires_at
  const [dates, course] = await Promise.all([datesOf(ctx, activity, attempt.user_id), findCourse(ctx, activity.course_id)])
  const ends = [attempt.expires_at, dates.closes_at, course?.ends_at].filter((moment) => moment != null)
  return ends.length === 0 ? null : new Date(Math.min(...ends.map(Number)))
}

/** The last moment to hand in: the end, or the end of the grace period where the quiz gives one. */
export async function deadline(ctx: Context, attempt: AttemptRow): Promise<Date | null> {
  const [end, quiz] = await Promise.all([endsAt(ctx, attempt), findQuiz(ctx, attempt.activity_id)])
  return end !== null && quiz?.time_expiry_action === 'grace' ? new Date(end.getTime() + (quiz.grace_seconds ?? defaultGraceSeconds) * 1000) : end
}

/** What the reader may see of this attempt now. Staff see everything; others nothing before the marks are released, to all or to them. */
export async function shown(ctx: Context, attempt: AttemptRow): Promise<Record<ReviewPart, boolean>> {
  const only = (test: (part: ReviewPart) => boolean) => Object.fromEntries(reviewParts.map((part) => [part, test(part)])) as Record<ReviewPart, boolean>
  if (await marksIn(ctx, attempt.activity_id)) return only(() => true)
  const [quiz, activity] = await Promise.all([findQuiz(ctx, attempt.activity_id), findActivity(ctx, attempt.activity_id)])
  if (!quiz || !activity || !(await isReleased(ctx, activity.id, attempt.user_id))) return only(() => false)

  const { closes_at } = await datesOf(ctx, activity, attempt.user_id)
  const recent = attempt.submitted_at !== null && attempt.submitted_at > minutesAgo(momentMinutes)
  const when = attempt.status === 'in_progress' ? 'during' : recent ? 'immediately' : isPast(closes_at) ? 'closed' : 'open'
  const column = (quiz.review as Record<string, Partial<Record<ReviewPart, boolean>>> | null)?.[when] ?? {}
  // Without the attempt itself there is nothing to attach the rest to, except the marks and the overall message.
  return only((part) => Boolean(column[part]) && (Boolean(column.attempt) || part === 'marks' || part === 'overall'))
}

const isReleased = (ctx: Context, activityId: number, userId: number): Promise<boolean> =>
  once(ctx, `mark released ${activityId} ${userId}`, async () => {
    const item = await ctx.db
      .selectFrom('grade_items')
      .leftJoin('grades', (join) => join.onRef('grades.grade_item_id', '=', 'grade_items.id').on('grades.user_id', '=', userId))
      .select(['grade_items.is_visible', 'grades.is_hidden'])
      .where('grade_items.activity_id', '=', activityId)
      .where('grade_items.deleted_at', 'is', null)
      .executeTakeFirst()
    return item?.is_visible === true && item.is_hidden !== true
  })

export async function view(ctx: Context, attempt: AttemptRow): Promise<Answer> {
  const seen = await within.view(ctx, attempt.activity_id)
  if (seen !== 'yes') return seen
  return knownIf((await owns(ctx, attempt)) || (await marks(ctx, attempt)))
}

const runs = async (ctx: Context, attempt: AttemptRow, end: Promise<Date | null>): Promise<boolean> => {
  const moment = await end
  return attempt.status === 'in_progress' && (await owns(ctx, attempt)) && (moment === null || isFuture(moment))
}

/** Change answers. */
export const update = async (ctx: Context, attempt: AttemptRow): Promise<Answer> =>
  (await runs(ctx, attempt, endsAt(ctx, attempt))) ? within.attempt(ctx, attempt.activity_id) : within.refusal(ctx, attempt.activity_id)

/** Still possible in the grace period, when answers can no longer change. */
export const submit = async (ctx: Context, attempt: AttemptRow): Promise<Answer> =>
  (await runs(ctx, attempt, deadline(ctx, attempt))) ? within.view(ctx, attempt.activity_id) : within.refusal(ctx, attempt.activity_id)

/** Opening the review page. Which parts of it a student sees is up to shown(). */
export async function review(ctx: Context, attempt: AttemptRow): Promise<Answer> {
  const seen = await view(ctx, attempt)
  if (seen !== 'yes' || (await marksIn(ctx, attempt.activity_id))) return seen
  const allowed = attempt.status !== 'in_progress' && (await shown(ctx, attempt)).attempt
  return allowed ? 'yes' : { no: 'The answers are not available yet.' }
}

/** Nobody marks themselves, and an abandoned attempt never counts, so it gets no marks. */
export const mark = async (ctx: Context, attempt: AttemptRow): Promise<Answer> =>
  attempt.user_id !== me(ctx) && attempt.status !== 'abandoned' && (await marks(ctx, attempt)) ? 'yes' : within.refusal(ctx, attempt.activity_id)
