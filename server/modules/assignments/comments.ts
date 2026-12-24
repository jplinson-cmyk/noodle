import type { Context, PersonContext } from '../../core/context.ts'
import { refuse } from '../../core/errors.ts'
import { oneOf } from '../../core/standing.ts'
import { allow, hasEnded, submission } from '../../rights/index.ts'
import { participantNumbers } from './roster.ts'
import { findWork, type Work } from './submissions.ts'
import { findTask, hidesNames, type Task } from './task.ts'

/** The short conversation under one version of the work, between its writers and the markers. */

async function open(ctx: PersonContext, submissionId: number): Promise<{ work: Work; task: Task }> {
  const work = await findWork(ctx, submissionId)
  allow(await submission.view(ctx, work))
  return { work, task: await findTask(ctx, work.activity_id) }
}

export async function commentsOn(ctx: PersonContext, submissionId: number) {
  const { work, task } = await open(ctx, submissionId)
  const comments = await ctx.db
    .selectFrom('submission_comments')
    .innerJoin('users', 'users.id', 'submission_comments.user_id')
    .select(['submission_comments.id', 'submission_comments.user_id', 'submission_comments.body', 'submission_comments.created_at', 'users.name'])
    .where('submission_id', '=', submissionId)
    .orderBy('submission_comments.id')
    .execute()
  const names = await writers(ctx, task, work, new Map(comments.map((comment) => [comment.user_id, comment.name])))
  return {
    canAdd: !hasEnded(task.course),
    comments: comments.map(({ id, user_id, body, created_at }) => ({ id, body, createdAt: created_at, writer: names.get(user_id) ?? '' })),
  }
}

/** Neither side learns a name that the assignment hides from them. */
async function writers(ctx: PersonContext, task: Task, work: Work, names: Map<number, string>): Promise<Map<number, string>> {
  const { assignment, activity } = task
  const isWriter = await submission.isMine(ctx, work)
  const students = await studentsAmong(ctx, task, [...names.keys()])
  const numbers = hidesNames(task) && !isWriter ? await participantNumbers(ctx, activity.id, students) : null
  const shown = (id: number, name: string) => {
    if (id === ctx.user.id) return 'You'
    if (students.includes(id)) return numbers ? `Participant ${numbers.get(id)}` : name
    return assignment.hide_grader && isWriter ? 'Marker' : name
  }
  return new Map([...names].map(([id, name]) => [id, shown(id, name)]))
}

/** Also those who left the course since. */
async function studentsAmong(ctx: Context, { course }: Task, userIds: number[]): Promise<number[]> {
  const rows = await ctx.db
    .selectFrom('enrolments')
    .select('user_id')
    .distinct()
    .where('course_id', '=', course.id)
    .where('role', '=', 'student')
    .where('user_id', '=', oneOf(userIds))
    .execute()
  return rows.map((row) => row.user_id)
}

export async function addComment(ctx: PersonContext, submissionId: number, body: string): Promise<void> {
  const { task } = await open(ctx, submissionId)
  if (hasEnded(task.course)) refuse('The course has ended.')
  await ctx.db.insertInto('submission_comments').values({ submission_id: submissionId, user_id: ctx.user.id, body }).execute()
}
