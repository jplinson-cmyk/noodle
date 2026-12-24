import type { Context } from '../../core/context.ts'

/** For "Your data". The files themselves are with the files of the person. */
export async function ownData({ db }: Context, userId: number): Promise<Record<string, unknown>> {
  return {
    submissions: await db
      .selectFrom('submissions')
      .innerJoin('activities', 'activities.id', 'submissions.activity_id')
      .select(['activities.title as assignment', 'submissions.number', 'submissions.submitted_at', 'submissions.body as text'])
      .where('submissions.user_id', '=', userId)
      .orderBy('submissions.id')
      .execute(),
    submission_comments: await db.selectFrom('submission_comments').select(['created_at', 'body']).where('user_id', '=', userId).orderBy('id').execute(),
  }
}
