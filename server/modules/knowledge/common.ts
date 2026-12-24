import type { Activity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { files } from '../../core/files.ts'

/** What files.store() and limitMb() want to know of the course, and its name for the print page. */
export const courseOf = (ctx: Context, { course_id }: Pick<Activity, 'course_id'>) =>
  ctx.db.selectFrom('courses').select(['title', 'max_upload_mb']).where('id', '=', course_id).executeTakeFirstOrThrow()

/** For <Avatar>. */
export const personOf = ({ name, avatar_file_id }: { name: string; avatar_file_id: number | null }) => ({
  name,
  picture: avatar_file_id === null ? null : files.url({ id: avatar_file_id }),
})
