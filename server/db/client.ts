import { Kysely, type KyselyPlugin, OperationNodeTransformer, PostgresDialect, type PrimitiveValueListNode, type ValueNode } from 'kysely'
import pg from 'pg'
import { config } from '../config.ts'
import type { DB } from './types.ts'

export type { DB }
export type Db = Kysely<DB>

const { builtins } = pg.types
const asUtc = (text: string) => new Date(`${text.replace(' ', 'T')}Z`)
const parsers: Record<number, (text: string) => unknown> = {
  [builtins.INT8]: Number,
  [builtins.NUMERIC]: Number,
  [builtins.TIMESTAMP]: asUtc,
  [builtins.DATE]: String,
}
const types = {
  getTypeParser: (oid: number, format?: string) => parsers[oid] ?? pg.types.getTypeParser(oid, format as 'text'),
} as pg.CustomTypesConfig

/** The columns have whole seconds. PostgreSQL would round up, and then "now" is a moment that is still to come. */
const utcText = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 19).replace('T', ' ') : value)

/** pg itself writes a Date in the time zone of the PC. */
class WriteUtc extends OperationNodeTransformer {
  protected override transformValue(node: ValueNode): ValueNode {
    return { ...node, value: utcText(node.value) }
  }
  protected override transformPrimitiveValueList(node: PrimitiveValueListNode): PrimitiveValueListNode {
    return { ...node, values: node.values.map(utcText) }
  }
}

const writer = new WriteUtc()
const writeUtc: KyselyPlugin = {
  transformQuery: ({ node }) => writer.transformNode(node),
  transformResult: async ({ result }) => result,
}

/** `seconds`: the longest one query may take. */
export function connect({ database = config.database.database, max = 10, seconds = 30 } = {}): Db {
  const pool = new pg.Pool({
    ...config.database,
    database,
    max,
    types,
    options: `-c timezone=UTC -c statement_timeout=${seconds * 1000}`,
  })
  // A connection that breaks while nobody uses it. The pool opens a new one; without a listener the program would stop.
  pool.on('error', () => {})
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }), plugins: [writeUtc] })
}
