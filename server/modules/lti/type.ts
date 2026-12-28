import { TRPCError } from '@trpc/server'
import { type LtiSettings, ltiDefaults, ltiSettings } from '../../../shared/lti.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { FieldErrors, fieldErrors } from '../../core/errors.ts'
import * as gradebook from '../../core/gradebook.ts'
import { staysWith, usableIn } from './launch.ts'

const own = ['lti_tool_id', 'url', 'custom_params', 'container'] as const

const settingsOf = (ctx: Context, activityId: number) => ctx.db.selectFrom('lti_activities').select(own).where('activity_id', '=', activityId).executeTakeFirst()

async function load(ctx: Context, { id }: Activity): Promise<LtiSettings> {
  const [row, item] = [await settingsOf(ctx, id), await gradebook.findColumn(ctx, id)]
  return {
    lti_tool_id: row?.lti_tool_id ?? null,
    url: row?.url ?? '',
    custom_params: row?.custom_params ?? '',
    container: (row?.container ?? 'default') as LtiSettings['container'],
    max_points: item?.max_points ?? ltiDefaults.max_points,
    pass_points: item?.pass_points ?? null,
  }
}

async function save(ctx: Context, activity: Activity, { lti_tool_id, url, custom_params, container, max_points, pass_points }: LtiSettings): Promise<void> {
  const tool = await usableIn(ctx, activity.course_id)
    .select(['id', 'url', 'accepts_grades'])
    .where('id', '=', lti_tool_id ?? 0)
    .executeTakeFirst()
  if (!tool) return fieldErrors({ 'settings.lti_tool_id': 'Choose one of the tools in the list.' })
  if (url !== '' && !staysWith(tool.url, url)) fieldErrors({ 'settings.url': `The address must be on the same site as the tool: ${new URL(tool.url).origin}.` })

  const row = { lti_tool_id: tool.id, url: url || null, custom_params: custom_params || null, container, updated_at: new Date() }
  await ctx.db
    .insertInto('lti_activities')
    .values({ ...row, activity_id: activity.id, created_at: row.updated_at })
    .onConflict((conflict) => conflict.column('activity_id').doUpdateSet(row))
    .execute()

  if (!tool.accepts_grades) return gradebook.closeColumn(ctx, activity, 'This tool cannot send grades back. Choose another completion rule.')
  try {
    await gradebook.updateItem(ctx, await gradebook.openColumn(ctx, activity), { max_points, pass_points })
  } catch (error) {
    // The gradebook names its own fields; the form has them under `settings`.
    if (!(error instanceof TRPCError && error.cause instanceof FieldErrors)) throw error
    fieldErrors(Object.fromEntries(Object.entries(error.cause.fields).map(([name, message]) => [`settings.${name}`, message])))
  }
}

export const ltiType = defineActivityType<LtiSettings>({
  key: 'lti',
  label: 'External tool',
  description: 'Opens a learning tool from another site, without a second log in.',
  icon: 'puzzle-piece',
  category: 'other',
  graded: true,
  usesGroups: false,
  defaults: ltiDefaults,
  settings: ltiSettings,
  load,
  save,
  completionRules: ['none', 'manual', 'viewed', 'passed'],
  submitters: async () => [],
  /** Also into a course that cannot use the tool: the page there says so, and a teacher can pick another. */
  async duplicate(ctx, from, to) {
    const row = await settingsOf(ctx, from.id)
    if (row)
      await ctx.db
        .insertInto('lti_activities')
        .values({ ...row, activity_id: to.id, created_at: new Date(), updated_at: new Date() })
        .execute()
    const item = await gradebook.findColumn(ctx, from.id)
    if (item?.deleted_at === null) await gradebook.updateItem(ctx, await gradebook.itemFor(ctx, to), { max_points: item.max_points, pass_points: item.pass_points })
  },
})
