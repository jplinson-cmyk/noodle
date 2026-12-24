import type { Context } from '../core/context.ts'
import { type Answer, knownIf } from './answer.ts'
import { findCourse, type Row } from './facts.ts'
import { canTeach, managesSite } from './roles.ts'

export { manage as viewAny } from './site.ts'

type BackupRow = Row<'backups', 'course_id' | 'options'>

/** Teachers get the backups of their course that have no people in them. */
export async function view(ctx: Context, backup: BackupRow): Promise<Answer> {
  if (managesSite(ctx.user)) return 'yes'
  const course = await findCourse(ctx, backup.course_id)
  const hasPeople = Boolean((backup.options as { people?: boolean } | null)?.people)
  return knownIf(course !== undefined && !hasPeople && (await canTeach(ctx, course)))
}
export { view as delete }
