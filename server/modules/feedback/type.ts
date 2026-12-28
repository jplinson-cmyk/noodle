import { type FeedbackSettings, feedbackDefaults, feedbackSettings } from '../../../shared/feedback.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { isYes, activity as rights } from '../../rights/index.ts'
import { copyItems, surveyOf } from './questions.ts'
import { clear, isAnswered, submitters } from './responses.ts'

async function load(ctx: Context, activity: Activity): Promise<FeedbackSettings> {
  const { activity_id: _, created_at: __, updated_at: ___, completion_message, next_url, ...own } = (await surveyOf(ctx, activity)).settings
  return { ...own, completion_message: completion_message ?? '', next_url: next_url ?? '' }
}

async function save(ctx: Context, { id }: Activity, settings: FeedbackSettings): Promise<void> {
  // Held, so that nobody answers under the old promise while it changes.
  const before = await ctx.db.selectFrom('feedbacks').select('is_anonymous').where('activity_id', '=', id).forUpdate().executeTakeFirst()
  if (before && before.is_anonymous !== settings.is_anonymous && (await isAnswered(ctx, id))) {
    fieldErrors({ 'settings.is_anonymous': 'People have already answered, so this cannot be changed.' })
  }
  const now = new Date()
  const row = { ...settings, completion_message: settings.completion_message || null, next_url: settings.next_url || null, updated_at: now }
  await ctx.db
    .insertInto('feedbacks')
    .values({ ...row, activity_id: id, created_at: now })
    .onConflict((conflict) => conflict.column('activity_id').doUpdateSet(row))
    .execute()
}

export const feedbackType = defineActivityType<FeedbackSettings>({
  key: 'feedback',
  label: 'Feedback',
  description: 'A survey with your own questions, with or without names.',
  icon: 'megaphone',
  category: 'communication',
  defaults: feedbackDefaults,
  settings: feedbackSettings,
  load,
  save,
  completionRules: ['none', 'manual', 'viewed', 'submitted'],
  async staffLinks(activity, ctx) {
    const at = `/activities/${activity.id}/feedback`
    return [
      ...(isYes(await rights.update(ctx, activity))
        ? [
            { label: 'Questions', url: `${at}/questions` },
            { label: 'Templates', url: `${at}/templates` },
          ]
        : []),
      { label: 'Analysis', url: `${at}/analysis` },
      { label: 'Responses', url: `${at}/responses` },
    ]
  },
  submitters,
  async duplicate(ctx, from, to) {
    for (const file of await files.of(ctx, 'activity', from.id, 'content')) await files.copy(ctx, file, ['activity', to.id])
    await save(ctx, to, await load(ctx, from))
    await copyItems(ctx, from.id, to.id)
  },
  reset: clear,
})
