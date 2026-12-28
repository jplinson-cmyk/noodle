import { randomUUID } from 'node:crypto'
import { sql } from 'kysely'
import type { CompletionCriteria, RestrictionSet } from '../../../shared/course.ts'
import type { FormatOptions } from '../../../shared/courses.ts'
import { activityTypes, type Course } from '../../core/activities.ts'
import type { Kind } from '../../core/audit.ts'
import { type CopiedIds, remapRestrictions } from '../../core/availability.ts'
import type { Context } from '../../core/context.ts'
import { files } from '../../core/files.ts'
import { type CourseTables, modules } from '../../core/module.ts'
import { oneOf } from '../../core/standing.ts'

/**
 * Copies every row that belongs to a course into another one that is still empty, and nothing of its people. Which tables
 * those are, the modules say (contentTables); how they hang together, the database says. So a new column or a new kind of
 * activity needs no change here, unless it keeps the number of a row inside a text or a list: see inside().
 *
 * shortcut: the rows of one course are in memory at once; go table by table when a course has hundreds of thousands of them.
 */

type Row = Record<string, any>
type Maps = Map<string, Map<number, number>>
type Facts = { columns: Map<string, { nullable: boolean; json: boolean }>; links: Map<string, string> }

/** Empty here means something else than "gone": a mark of its own, or a question drawn by chance. Without its target such a row is left out. */
const mustLead = ['grade_items.activity_id', 'quiz_slots.question_id']
/** Some of these belong to the whole site. The copy uses the same one. */
const shared = ['scales', 'lti_tools']
/** They can come back, but not into a copy. */
const withoutDeleted = ['sections', 'activities', 'grade_items']

/** What is not the same in a copy: how far people have come, and what opens a door. */
const anew: Record<string, () => Row> = {
  groups: () => ({ enrolment_key: null }),
  calendar_events: () => ({ subscription_id: null }),
  assignments: () => ({ revealed_at: null }),
  workshops: () => ({ phase: 'setup', scheduled_allocation: null }),
  // Without its secret a tool cannot be used, so it waits for somebody to set it up.
  lti_tools: () => ({ client_id: randomUUID(), consumer_key: null, secret: null, is_enabled: false }),
}

/** me: who asked for the copy. Gives the names of the activities that were left out, because their add-on is not here. */
export async function copyRows(ctx: Context, from: Course, to: Course, me: number): Promise<string[]> {
  const tables: CourseTables = Object.assign({}, ...modules().map((module) => module.contentTables))
  const facts = await factsOf(ctx, Object.keys(tables))
  const order = inOrder(tables, facts)
  const maps: Maps = new Map([['courses', new Map([[from.id, to.id]])]])
  const leftOut: string[] = []

  // First every row gets its new number, so that a text can lead to any of them.
  const found: [table: string, rows: Row[]][] = []
  for (const table of order) {
    let rows = await rowsOf(ctx, table, tables[table as keyof CourseTables] as [string, string], maps)
    if (table === 'activities') {
      const known = activityTypes()
      leftOut.push(...rows.filter((row) => !known.has(row.type)).map((row) => row.title))
      rows = rows.filter((row) => known.has(row.type))
    }
    const { columns, links } = facts.get(table) as Facts
    rows = rows.filter((row) =>
      [...links].every(([column, target]) => {
        const isLost = row[column] !== null && maps.has(target) && !leads(maps, target, row[column])
        return !isLost || (columns.get(column)?.nullable && !mustLead.includes(`${table}.${column}`))
      }),
    )
    found.push([table, rows])
    if (columns.has('id')) maps.set(table, await newIds(ctx, table, rows))
  }
  maps.set('files', await copyFiles(ctx, maps))

  const late: { table: string; column: string; id: number; value: number }[] = []
  const written = new Set(['courses'])
  for (const [table, rows] of found) {
    const { columns, links } = facts.get(table) as Facts
    const copies = rows.map((row) => {
      const copy: Row = {}
      for (const [column, { json }] of columns) {
        const target = links.get(column)
        const value: any = target ? linked(maps, target, row[column], me) : inside(maps, table, column, row[column])
        copy[column] = json && value !== null ? JSON.stringify(value) : value
        if (target && value !== null && maps.has(target) && !written.has(target)) {
          late.push({ table, column, id: maps.get(table)?.get(row.id) as number, value })
          copy[column] = null
        }
      }
      if (columns.has('id')) copy.id = maps.get(table)?.get(row.id)
      return { ...copy, ...anew[table]?.() }
    })
    for (let at = 0; at < copies.length; at += 500)
      await ctx.db
        .insertInto(table as 'pages')
        .values(copies.slice(at, at + 500) as never)
        .execute()
    written.add(table)
  }

  // Two rows can lead to each other, such as an activity and the section inside it.
  for (const some of Map.groupBy(late, ({ table, column }) => `${table}.${column}`).values()) {
    const [{ table, column }] = some as [(typeof late)[number]]
    await sql`update ${sql.table(table)} as t set ${sql.ref(column)} = link.value
      from unnest(${some.map((one) => one.id)}::bigint[], ${some.map((one) => one.value)}::bigint[]) as link(id, value) where t.id = link.id`.execute(ctx.db)
  }

  await finish(ctx, from, to, maps)
  return leftOut
}

/** What the course itself says about its content. */
async function finish(ctx: Context, from: Course, to: Course, maps: Maps): Promise<void> {
  const activities = maps.get('activities') ?? new Map<number, number>()
  const options = from.format_options as FormatOptions | null
  const criteria = from.completion_criteria as CompletionCriteria | null
  const { activities: chosen } = criteria ?? {}
  const json = (value: unknown) => (value === null ? null : JSON.stringify(value))
  await ctx.db
    .updateTable('courses')
    .set({
      summary: inside(maps, 'courses', 'summary', from.summary) as string | null,
      default_grouping_id: maps.get('groupings')?.get(from.default_grouping_id ?? 0) ?? null,
      format_options: json(options && { ...options, activity_id: activities.get(options.activity_id ?? 0) ?? null }),
      completion_criteria: json(criteria && { ...criteria, ...(chosen && { activities: { ...chosen, ids: chosen.ids?.flatMap((id) => activities.get(id) ?? []) ?? null } }) }),
    })
    .where('id', '=', to.id)
    .execute()
}

/** Columns and links as the database has them. */
async function factsOf(ctx: Context, tables: string[]): Promise<Map<string, Facts>> {
  const { rows: columns } = await sql<{ of: string; name: string; nullable: boolean; json: boolean }>`
    select table_name as of, column_name as name, is_nullable = 'YES' as nullable, data_type in ('json', 'jsonb') as json
    from information_schema.columns where table_schema = 'public' and table_name = any(${tables}) and is_generated = 'NEVER'`.execute(ctx.db)
  // The settings of an activity share its number, so what leads to them leads to the activity.
  const { rows: links } = await sql<{ of: string; name: string; target: string }>`
    select mine.relname as of, a.attname as name, case when f.attname = 'activity_id' then 'activities' else theirs.relname end as target
    from pg_constraint c
    join pg_class mine on mine.oid = c.conrelid
    join pg_class theirs on theirs.oid = c.confrelid
    cross join unnest(c.conkey, c.confkey) as pair(mine, theirs)
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = pair.mine
    join pg_attribute f on f.attrelid = c.confrelid and f.attnum = pair.theirs
    where c.contype = 'f' and mine.relnamespace = 'public'::regnamespace and mine.relname = any(${tables}) and f.attname in ('id', 'activity_id')`.execute(ctx.db)
  return new Map(
    tables.map((table) => [
      table,
      {
        columns: new Map(columns.filter((one) => one.of === table).map(({ name, nullable, json }) => [name, { nullable, json }])),
        links: new Map(links.filter((one) => one.of === table).map(({ name, target }) => [name, target])),
      },
    ]),
  )
}

/** Whatever a row leads to comes before it, as far as that goes. */
function inOrder(tables: CourseTables, facts: Map<string, Facts>): string[] {
  const order = new Set<string>()
  const begun = new Set<string>()
  const add = (table: string) => {
    if (begun.has(table) || !Object.hasOwn(tables, table)) return
    begun.add(table)
    const parent = tables[table as keyof CourseTables]
    if (parent) add(parent[0])
    for (const target of facts.get(table)?.links.values() ?? []) add(target)
    order.add(table)
  }
  Object.keys(tables).forEach(add)
  order.delete('courses')
  return [...order]
}

async function rowsOf(ctx: Context, table: string, [parent, column]: [string, string], maps: Maps): Promise<Row[]> {
  const above = [...(maps.get(parent)?.keys() ?? [])]
  const { rows } = await sql<Row>`select t.* from ${sql.table(table)} t where t.${sql.ref(column)} = ${oneOf(above)}
    ${withoutDeleted.includes(table) ? sql`and t.deleted_at is null` : sql``}
    ${table === 'calendar_events' ? sql`and t.type = 'course'` : sql``}
    ${
      table === 'sections'
        ? // The inside of a deleted subsection would stand between the others.
          sql`and (t.parent_activity_id is null or exists (select from activities a where a.id = t.parent_activity_id and a.deleted_at is null and a.type = any(${[...activityTypes().keys()]})))`
        : sql``
    }
    order by t.${sql.ref(column)}`.execute(ctx.db)
  return rows
}

async function newIds(ctx: Context, table: string, rows: Row[]): Promise<Map<number, number>> {
  const { rows: next } = await sql<{ id: number }>`select nextval(pg_get_serial_sequence(${table}, 'id')) as id from generate_series(1, ${rows.length}::int)`.execute(ctx.db)
  const ids = next.map((row) => row.id).sort((a, b) => a - b)
  // In the order of the originals: some lists go by number.
  return new Map(
    rows
      .map((row): number => row.id)
      .sort((a, b) => a - b)
      .map((id, place) => [id, ids[place] as number]),
  )
}

/** Files hang on a thing by its name: 'book_chapter' for a row of book_chapters. */
async function copyFiles(ctx: Context, maps: Maps): Promise<Map<number, number>> {
  const copied = new Map<number, number>()
  for (const [table, map] of [...maps]) {
    const kind = table.replace(/ies$/, 'y').replace(/s$/, '') as Kind
    const rows = await ctx.db
      .selectFrom('files')
      .selectAll()
      .where('attachable_type', '=', kind)
      .where('attachable_id', '=', oneOf([...map.keys()]))
      .orderBy('id')
      .execute()
    for (const file of rows) {
      try {
        copied.set(file.id, (await files.copy(ctx, file, [kind, map.get(file.attachable_id) as number])).id)
      } catch (error) {
        // Lost before this copy. That is no reason to go without the rest.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
  }
  return copied
}

const leads = (maps: Maps, target: string, id: number): boolean => maps.get(target)?.has(id) === true || shared.includes(target)

function linked(maps: Maps, target: string, id: number | null, me: number): number | null {
  if (id === null) return null
  // The copy is the work of whoever asked for it.
  if (target === 'users') return me
  return maps.get(target)?.get(id) ?? (shared.includes(target) ? id : null)
}

/** Texts can hold addresses of this course, and a few columns hold the number of a row without the database knowing. */
function inside(maps: Maps, table: string, column: string, value: any): unknown {
  if (value === null || value === undefined) return null
  const to = (name: string) => maps.get(name) ?? new Map<number, number>()
  if (column === 'availability' && (table === 'sections' || table === 'activities')) {
    const ids: CopiedIds = { activities: to('activities'), items: to('grade_items'), groups: to('groups'), groupings: to('groupings') }
    return remapRestrictions(value as RestrictionSet, ids)
  }
  if (table === 'lesson_pages' && column === 'answers') {
    return (value as Row[]).map((answer) => ({
      ...(deep(maps, answer) as Row),
      ...(/^\d+$/.test(String(answer.jump)) && { jump: String(to('lesson_pages').get(Number(answer.jump)) ?? 'next') }),
    }))
  }
  if (table === 'record_sets' && column === 'sort_by') return /^\d+$/.test(value) ? String(to('record_fields').get(Number(value)) ?? 'added') : value
  return deep(maps, value)
}

function deep(maps: Maps, value: unknown): unknown {
  if (typeof value === 'string') return relinked(maps, value)
  if (Array.isArray(value)) return value.map((one) => deep(maps, one))
  if (value === null || typeof value !== 'object' || value instanceof Date) return value
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, deep(maps, one)]))
}

/** Only an address on this site: nothing but a space, a bracket or a quote before the slash. */
export const relinked = (maps: Maps, text: string): string =>
  text.replace(/(?<![^\s("'<=[])\/(files|activities|courses)\/(\d{1,15})(?!\d)/g, (whole, name: string, id: string) => {
    const copy = maps.get(name)?.get(Number(id))
    return copy === undefined ? whole : `/${name}/${copy}`
  })
