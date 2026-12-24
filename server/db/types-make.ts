// node server/db/types-make.ts: writes types.ts from the tables of the database in .env. Run it after a new migration.
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { sql } from 'kysely'
import { connect } from './client.ts'

type Column = { table: string; name: string; type: string; optional: boolean; nullable: boolean }

/** What is in a json column, where it is simple. The others are `unknown`: say or check what you expect. */
const json: Record<string, string> = {
  'enrolments.completed_activity_ids': 'number[]',
  'scales.words': 'string[]',
  'submissions.confirmed_by': 'number[]',
  'users.interests': 'string[]',
}

const plain: Record<string, string> = {
  bool: 'boolean',
  int2: 'number',
  int4: 'number',
  int8: 'number',
  numeric: 'number',
  text: 'string',
  timestamp: 'Date',
  uuid: 'string',
  varchar: 'string',
}

function typeOf({ table, name, type, nullable, optional }: Column): string {
  const none = nullable ? ' | null' : ''
  const inside = json[`${table}.${name}`]
  if (type === 'json') return `Json<${inside ? inside + none : 'unknown'}, string${none}>`
  const known = plain[type]
  if (!known) throw new Error(`${table}.${name}: no type for ${type}`)
  return optional ? `Generated<${known}${none}>` : known + none
}

const db = connect({ max: 1 })
const { rows } = await sql<Column>`
  select c.relname as "table", a.attname as name, t.typname as type, a.atthasdef or a.attidentity <> '' as optional, not a.attnotnull as nullable
  from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_type t on t.oid = a.atttypid
  where c.relnamespace = current_schema()::regnamespace and c.relkind = 'r' and c.relname <> 'noodle_migrations' and a.attnum > 0 and not a.attisdropped
  order by c.relname, a.attnum`.execute(db)
await db.destroy()

const tables = Map.groupBy(rows, (row) => row.table)
const lines = [
  '// Written by types-make.ts. Do not edit.',
  "import type { ColumnType, Generated } from 'kysely'",
  '',
  '/** Read as a value, written as text: JSON.stringify(value). An array given as it is would become a list of PostgreSQL. */',
  'type Json<Read, Write> = ColumnType<Read, Write, Write>',
  '',
  'export type DB = {',
]
for (const [table, columns] of tables) {
  lines.push(`  ${table}: {`, ...columns.map((column) => `    ${column.name}: ${typeOf(column)}`), '  }')
}
await writeFile(path.join(import.meta.dirname, 'types.ts'), `${[...lines, '}'].join('\n')}\n`)
