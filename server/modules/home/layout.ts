import { type Insertable, type Selectable, sql } from 'kysely'
import { type TextBlock, textBlock } from '../../../shared/home.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { found, missing, refuse } from '../../core/errors.ts'
import { all } from '../../core/module.ts'
import type { DB } from '../../db/types.ts'
import { lockPerson } from './common.ts'

/** The blocks on one person's dashboard. The standard set has no rows: they are written on the first change. */

type Region = 'main' | 'side'
type Row = Selectable<DB['dashboard_blocks']>
type Placed = { id: number | null; type: string; region: Region; config: unknown }

const standard: Record<Region, string[]> = { main: ['timeline', 'recent', 'courses'], side: ['calendar', 'upcoming'] }

/** An empty dashboard keeps this one row, or removing the last block would bring the standard set back. */
const marker = 'none'

const labels = (): Map<string, string> => new Map(all('blocks').map((block) => [block.key, block.label]))

/** Names a block even before it has a row. Only text blocks may repeat, so only they need their number. */
const keyOf = ({ type, id }: Placed): string => (type === 'text' ? `text-${id}` : type)

const rowsOf = (ctx: PersonContext): Promise<Row[]> =>
  ctx.db.selectFrom('dashboard_blocks').selectAll().where('user_id', '=', ctx.user.id).orderBy('position').orderBy('id').execute()

const standardSet = (): Placed[] => (['main', 'side'] as const).flatMap((region) => standard[region].map((type) => ({ id: null, type, region, config: null })))

/** The block of a plugin that is turned off keeps its row and is left out, as the marker is. */
function placed(rows: Row[]): Placed[] {
  if (rows.length === 0) return standardSet()
  const known = labels()
  return rows.filter((row) => known.has(row.type)).map(({ id, type, region, config }) => ({ id, type, region: region === 'side' ? 'side' : 'main', config }))
}

const textOf = (config: unknown): TextBlock => textBlock.catch({ title: '', body: '' }).parse(config)

export async function readDashboard(ctx: PersonContext) {
  const known = labels()
  const blocks = placed(await rowsOf(ctx))
  const inRegion = (region: Region) =>
    blocks
      .filter((block) => block.region === region)
      .map((block) => {
        const text = block.type === 'text' ? textOf(block.config) : null
        return { key: keyOf(block), type: block.type, label: text?.title || (known.get(block.type) ?? ''), text }
      })
  return { main: inRegion('main'), side: inRegion('side'), available: available(blocks) }
}

/** What this person has not placed yet. Text can be added any number of times. */
const available = (blocks: Placed[]) => all('blocks').filter(({ key }) => key === 'text' || !blocks.some((block) => block.type === key))

/** Everything a change needs, with the standard set as rows. Two first changes at once do not write it twice. */
async function change(ctx: PersonContext, work: (ctx: PersonContext, blocks: (Placed & { id: number })[]) => Promise<void>): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await lockPerson(ctx)
    if ((await rowsOf(ctx)).length === 0) {
      const inside = (type: string, region: Region, position: number): Insertable<DB['dashboard_blocks']> => ({ user_id: ctx.user.id, type, region, position })
      const rows = (['main', 'side'] as const).flatMap((region) => standard[region].map((type, position) => inside(type, region, position)))
      await ctx.db
        .insertInto('dashboard_blocks')
        .values([...rows, inside(marker, 'main', 0)])
        .execute()
    }
    await work(ctx, placed(await rowsOf(ctx)) as (Placed & { id: number })[])
  })
}

const find = <Block extends Placed>(blocks: Block[], key: string): Block => found(blocks.find((block) => keyOf(block) === key))

export async function addBlock(ctx: PersonContext, type: string): Promise<void> {
  await change(ctx, async (ctx, blocks) => {
    if (!available(blocks).some((block) => block.key === type)) refuse('This block is on your Dashboard already.')
    // Counting is not enough: what was removed left a gap.
    const last = sql<number>`(select coalesce(max(position), 0) + 1 from dashboard_blocks where user_id = ${ctx.user.id})`
    await ctx.db.insertInto('dashboard_blocks').values({ user_id: ctx.user.id, type, region: 'main', position: last }).execute()
  })
}

/** position counts from 0 among the blocks of that region, without the one that moves. */
export async function placeBlock(ctx: PersonContext, key: string, region: Region, position: number): Promise<void> {
  await change(ctx, async (ctx, blocks) => {
    const block = find(blocks, key)
    const order = blocks.filter((other) => other.region === region && other !== block)
    order.splice(position, 0, block)
    for (const [place, { id }] of order.entries()) await ctx.db.updateTable('dashboard_blocks').set({ region, position: place }).where('id', '=', id).execute()
  })
}

export async function removeBlock(ctx: PersonContext, key: string): Promise<void> {
  await change(ctx, async (ctx, blocks) => {
    await ctx.db.deleteFrom('dashboard_blocks').where('id', '=', find(blocks, key).id).execute()
  })
}

export async function writeText(ctx: PersonContext, key: string, text: TextBlock): Promise<void> {
  await change(ctx, async (ctx, blocks) => {
    const { id, type } = find(blocks, key)
    if (type !== 'text') missing()
    await ctx.db
      .updateTable('dashboard_blocks')
      .set({ config: JSON.stringify(text), updated_at: new Date() })
      .where('id', '=', id)
      .execute()
  })
}

/** Back to the standard set. */
export const clearDashboard = async (ctx: Context, userId: number): Promise<void> => {
  await ctx.db.deleteFrom('dashboard_blocks').where('user_id', '=', userId).execute()
}
