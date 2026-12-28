import { sql } from 'kysely'
import { activityType, activityTypes } from '../../core/activities.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { settings } from '../../core/settings.ts'

/** Every kind of activity, how many there are, and whether teachers can add more. */
export async function typeList(ctx: PersonContext) {
  const off = await settings.get(ctx, 'disabled_activity_types')
  const counts = await ctx.db
    .selectFrom('activities')
    .select((e) => ['type', e.fn.countAll<number>().as('used')])
    .where('deleted_at', 'is', null)
    .groupBy('type')
    .execute()
  const used = new Map(counts.map((row) => [row.type, Number(row.used)]))
  return [...activityTypes().values()]
    .map(({ key, label, icon, category }) => ({ key, label, icon, category, used: used.get(key) ?? 0, on: !off.includes(key) }))
    .sort((one, other) => one.label.localeCompare(other.label))
}

/** A type that is off cannot be added any more. Activities that exist keep working. */
export async function switchType(ctx: PersonContext, key: string, on: boolean): Promise<void> {
  activityType(key)
  await inTransaction(ctx, async (ctx) => {
    // The setting is one list, and two switches pressed at the same moment would each save the list without the other.
    await sql`lock table settings in share row exclusive mode`.execute(ctx.db)
    ctx.memo.clear()
    const others = (await settings.get(ctx, 'disabled_activity_types')).filter((one) => one !== key)
    await settings.change(ctx, { disabled_activity_types: on ? others : [...others, key] })
  })
}
