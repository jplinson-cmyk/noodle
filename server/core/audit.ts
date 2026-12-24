import type { Context } from './context.ts'

/** Kept with the address they came from. */
export const signIns = ['user.login', 'user.login_failed', 'user.two_step_failed']

/** Short names of things, as they stand in the columns subject_type and attachable_type. */
export type Kind =
  | 'user'
  | 'cohort'
  | 'profile_field'
  | 'policy'
  | 'data_request'
  | 'category'
  | 'course'
  | 'enrolment'
  | 'enrolment_method'
  | 'group'
  | 'grouping'
  | 'section'
  | 'activity'
  | 'submission'
  | 'question'
  | 'quiz_attempt'
  | 'quiz_answer'
  | 'discussion'
  | 'post'
  | 'conversation'
  | 'message'
  | 'grade_item'
  | 'grade'
  | 'grade_category'
  | 'scale'
  | 'outcome'
  | 'file'
  | 'badge'
  | 'book_chapter'
  | 'wiki_page'
  | 'record'
  | 'workshop_submission'
  | 'glossary_entry'
  | 'lesson_attempt'
  | 'lti_tool'

type About = {
  /** What it happened to. */
  subject?: [kind: Kind, id: number] | null
  courseId?: number | null
  /** More about it: old and new, for example. Never a password, a key or a whole text. */
  data?: Record<string, unknown>
  /** Who did it: the one who asks, unless said otherwise. Null: the system. */
  userId?: number | null
}

/** Writes one line in the log of the site. Lines are never changed. */
export async function audit(ctx: Context, name: string, { subject, courseId, data, userId = ctx.user?.id }: About = {}): Promise<void> {
  await ctx.db
    .insertInto('audit_events')
    .values({
      name,
      user_id: userId ?? null,
      course_id: courseId ?? null,
      subject_type: subject?.[0] ?? null,
      subject_id: subject?.[1] ?? null,
      data: data && Object.keys(data).length > 0 ? JSON.stringify(data) : null,
      ip_address: signIns.includes(name) && ctx.ip ? ctx.ip : null,
      created_at: new Date(),
    })
    .execute()
}
