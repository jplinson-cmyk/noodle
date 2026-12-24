import type { Context } from '../core/context.ts'
import { marksIn, within } from './activity.ts'
import { type Answer, knownIf } from './answer.ts'
import { type ActivityRow, finder, me, minutesAgo, type Row } from './facts.ts'

type EntryRow = Row<'glossary_entries', 'activity_id' | 'user_id' | 'is_approved' | 'created_at' | 'deleted_at'>

/** How long the writer of an approved entry can still change it. */
export const editMinutes = 30

const findGlossary = finder('glossary', (ctx, ids) =>
  ctx.db.selectFrom('glossaries').select(['activity_id as id', 'always_editable', 'allows_comments']).where('activity_id', 'in', ids).execute(),
)

/** An entry waiting for approval is known only to its author and to staff. */
export async function view(ctx: Context, entry: EntryRow): Promise<Answer> {
  const seen = await within.view(ctx, entry.activity_id)
  if (seen !== 'yes') return seen
  return knownIf(entry.deleted_at === null && (entry.is_approved || entry.user_id === me(ctx) || (await marksIn(ctx, entry.activity_id))))
}

export const create = async (ctx: Context, activity: Pick<ActivityRow, 'id'>): Promise<Answer> =>
  (await marksIn(ctx, activity.id)) ? within.view(ctx, activity.id) : within.participate(ctx, activity.id)

/** Also deleting. */
export async function update(ctx: Context, entry: EntryRow): Promise<Answer> {
  const seen = await view(ctx, entry)
  if (seen !== 'yes' || (await marksIn(ctx, entry.activity_id))) return seen
  if (entry.user_id !== me(ctx)) return 'no'
  const glossary = await findGlossary(ctx, entry.activity_id)
  const late = entry.is_approved && !glossary?.always_editable && entry.created_at !== null && entry.created_at < minutesAgo(editMinutes)
  return late ? { no: 'The time to change this entry has passed.' } : within.participate(ctx, entry.activity_id)
}

export async function approve(ctx: Context, entry: EntryRow): Promise<Answer> {
  const seen = await view(ctx, entry)
  return seen !== 'yes' || (await marksIn(ctx, entry.activity_id)) ? seen : 'no'
}

export async function comment(ctx: Context, entry: EntryRow): Promise<Answer> {
  const seen = await view(ctx, entry)
  if (seen !== 'yes') return seen
  if (!(await findGlossary(ctx, entry.activity_id))?.allows_comments) return { no: 'Comments are switched off.' }
  return (await marksIn(ctx, entry.activity_id)) ? 'yes' : within.participate(ctx, entry.activity_id)
}
