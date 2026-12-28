import type { Insertable } from 'kysely'
import type { Activity, Course } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import type { DB } from '../../db/types.ts'

type Table = 'pages' | 'links' | 'file_resources' | 'folders' | 'books' | 'choices'

/** Writes the settings of an activity, which are one row in the table of its type. */
export async function keep<Name extends Table>(
  ctx: Context,
  table: Name,
  activityId: number,
  settings: Omit<Insertable<DB[Name]>, 'activity_id' | 'created_at' | 'updated_at'>,
): Promise<void> {
  const row = { ...settings, updated_at: new Date() }
  await ctx.db
    // Kysely cannot type a query for six tables at once, so the check of the columns is the one above.
    .insertInto(table as 'books')
    .values({ ...(row as object), activity_id: activityId, created_at: row.updated_at })
    .onConflict((conflict) => conflict.column('activity_id').doUpdateSet(row as object))
    .execute()
}

export const courseOf = async (ctx: Context, { course_id }: Pick<Activity, 'course_id'>): Promise<Course> =>
  found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', course_id).executeTakeFirst())
