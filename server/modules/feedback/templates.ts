import { isAsked } from '../../../shared/feedback.ts'
import type { Activity } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { fieldErrors, found, refuse } from '../../core/errors.ts'
import { managesSite } from '../../rights/index.ts'
import { append, deleteItems, type Kept } from './questions.ts'

/** Those of this course and those of the whole site, never of another course. */
const templatesFor = (ctx: Context, { course_id }: Activity) =>
  ctx.db
    .selectFrom('feedback_templates')
    .select(['id', 'title', 'course_id', 'items'])
    .where((eb) => eb.or([eb('course_id', 'is', null), eb('course_id', '=', course_id)]))

export async function list(ctx: PersonContext, activity: Activity) {
  const rows = await templatesFor(ctx, activity).orderBy('title').orderBy('id').execute()
  return rows.map(({ id, title, course_id, items }) => ({
    id,
    title,
    everywhere: course_id === null,
    questions: (items as Kept[]).filter(({ type }) => isAsked(type)).length,
    mayDelete: course_id !== null || managesSite(ctx.user),
  }))
}

export async function save(ctx: PersonContext, activity: Activity, { title, everywhere }: { title: string; everywhere: boolean }): Promise<void> {
  if (everywhere && !managesSite(ctx.user)) refuse()
  const items: Kept[] = await ctx.db
    .selectFrom('feedback_items')
    .select(['type', 'prompt', 'label', 'is_required', 'options'])
    .where('activity_id', '=', activity.id)
    .where('deleted_at', 'is', null)
    .orderBy('position')
    .orderBy('id')
    .execute()
  if (items.length === 0) fieldErrors({ title: 'This survey has no questions to save yet.' })
  const now = new Date()
  await ctx.db
    .insertInto('feedback_templates')
    .values({ course_id: everywhere ? null : activity.course_id, user_id: ctx.user.id, title, items: JSON.stringify(items), created_at: now, updated_at: now })
    .execute()
}

/** Puts its questions after those of the survey, or instead of them. */
export async function use(ctx: Context, activity: Activity, id: number, replace: boolean): Promise<{ title: string }> {
  const { title, items } = found(await templatesFor(ctx, activity).where('id', '=', id).executeTakeFirst())
  if (replace) await deleteItems(ctx, activity.id)
  await append(ctx, activity.id, items as Kept[])
  return { title }
}

export async function remove(ctx: PersonContext, activity: Activity, id: number): Promise<void> {
  const template = found(await templatesFor(ctx, activity).where('id', '=', id).executeTakeFirst())
  if (template.course_id === null && !managesSite(ctx.user)) refuse()
  await ctx.db.deleteFrom('feedback_templates').where('id', '=', id).execute()
}
