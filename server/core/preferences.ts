import { type Context, once } from './context.ts'

const of = (ctx: Context, userId: number) =>
  once(ctx, `preferences ${userId}`, async () => {
    const rows = await ctx.db.selectFrom('user_preferences').select(['name', 'value']).where('user_id', '=', userId).execute()
    return new Map(rows.map((row) => [row.name, row.value === null ? null : JSON.parse(row.value)]))
  })

/** Small choices a person makes on screen. All of one person are read in one query. */
export const preferences = {
  async get<Value>(ctx: Context, userId: number, name: string, otherwise: Value): Promise<Value> {
    const all = await of(ctx, userId)
    return all.has(name) ? (all.get(name) as Value) : otherwise
  },

  /** Anything that JSON can hold. Check it before. */
  async set(ctx: Context, userId: number, name: string, value: unknown): Promise<void> {
    const text = JSON.stringify(value)
    await ctx.db
      .insertInto('user_preferences')
      .values({ user_id: userId, name, value: text })
      .onConflict((row) => row.columns(['user_id', 'name']).doUpdateSet({ value: text, updated_at: new Date() }))
      .execute()
    ctx.memo.delete(`preferences ${userId}`)
  },
}
