import { sql } from 'kysely'
import { WORKFLOW } from '../../../shared/assignments.ts'
import { completionRules, groupModes } from '../../../shared/course.ts'
import { courseFormats } from '../../../shared/courses.ts'
import { forumKinds } from '../../../shared/forums.ts'
import { AGGREGATIONS } from '../../../shared/grades.ts'
import { courseRoles } from '../../../shared/people.ts'
import { behaviours, questionTypes } from '../../../shared/questions.ts'
import { gradingMethods } from '../../../shared/quizzes.ts'
import { fieldTypes } from '../../../shared/records.ts'
import { phases, strategies } from '../../../shared/workshop.ts'
import type { Context } from '../../core/context.ts'
import { type CourseTables, modules } from '../../core/module.ts'
import { clean } from '../../core/text.ts'
import { BadBackup, damaged } from './archive.ts'

/**
 * What belongs to a course, and what a value from a backup has to look like. The modules say which tables (contentTables,
 * peopleTables), the database says which columns and links they have. So neither a new column nor a new kind of activity needs a change here.
 */

type Column = { type: string; nullable: boolean }
export type Table = {
  name: string
  /** The table its rows hang on, and by which column. Null for the course itself. */
  parent: [table: string, column: string] | null
  /** Without passwords and keys, which never go into a file or come out of one. */
  columns: Map<string, Column>
  /** column => table it leads to */
  links: Map<string, string>
}

const secret = ['password', 'enrolment_key', 'secret', 'consumer_key']
/** What teachers gave for the work of people. A backup can leave it out. */
export const gradeTables = ['grades', 'grading_results']

/** Empty here means "everyone" or "something else", so a row whose link is gone is left out instead. */
export const mustLead = new Set([
  'grade_items.activity_id',
  'quiz_slots.question_id',
  'posts.private_to_user_id',
  'assignment_overrides.user_id',
  'assignment_overrides.group_id',
  'quiz_overrides.user_id',
  'quiz_overrides.group_id',
  'wiki_pages.user_id',
  'wiki_pages.group_id',
])

/** Every table of a course, each one after those it cannot do without. */
export async function tablesOf(ctx: Context, people: boolean): Promise<Table[]> {
  const parents: CourseTables = Object.assign({}, ...modules().map((module) => module.contentTables), ...(people ? modules().map((module) => module.peopleTables) : []))
  const names = Object.keys(parents)
  const { rows: columns } = await sql<{ of: string; name: string; nullable: boolean; type: string }>`
    select table_name as of, column_name as name, is_nullable = 'YES' as nullable, data_type as type
    from information_schema.columns
    where table_schema = 'public' and table_name = any(${names}) and is_generated = 'NEVER' and column_name <> all(${secret})
    order by ordinal_position`.execute(ctx.db)
  // The settings of an activity share its number, so what leads to them leads to the activity.
  const { rows: links } = await sql<{ of: string; name: string; target: string }>`
    select mine.relname as of, a.attname as name, case when f.attname = 'activity_id' then 'activities' else theirs.relname end as target
    from pg_constraint c
    join pg_class mine on mine.oid = c.conrelid
    join pg_class theirs on theirs.oid = c.confrelid
    cross join unnest(c.conkey, c.confkey) as pair(mine, theirs)
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = pair.mine
    join pg_attribute f on f.attrelid = c.confrelid and f.attnum = pair.theirs
    where c.contype = 'f' and mine.relnamespace = 'public'::regnamespace and mine.relname = any(${names}) and f.attname in ('id', 'activity_id')`.execute(ctx.db)

  const all = new Map(
    names.map((name): [string, Table] => [
      name,
      {
        name,
        parent: parents[name as keyof CourseTables] ?? null,
        columns: new Map(columns.filter((one) => one.of === name).map(({ name, nullable, type }) => [name, { nullable, type }])),
        links: new Map(links.filter((one) => one.of === name).map(({ name, target }) => [name, target])),
      },
    ]),
  )
  const order = new Set<Table>()
  const begun = new Set<string>()
  const add = (name: string) => {
    const table = all.get(name)
    if (!table || begun.has(name)) return
    begun.add(name)
    if (table.parent) add(table.parent[0])
    // A link that can be empty is filled in afterwards. A section can stand in an activity, and that activity in a section.
    for (const [column, target] of table.links) if (!table.columns.get(column)?.nullable || mustLead.has(`${name}.${column}`)) add(target)
    order.add(table)
  }
  names.forEach(add)
  return [...order]
}

/** Files hang on a thing by its name: 'book_chapter' for a row of book_chapters. */
export const kindOf = (table: string): string => table.replace(/ies$/, 'y').replace(/s$/, '')

/** Columns that take only words of a list. The database does not check them. */
const words: Record<string, readonly string[]> = {
  'courses.format': Object.keys(courseFormats),
  'courses.group_mode': groupModes,
  'activities.group_mode': groupModes,
  'activities.completion_rule': completionRules,
  'enrolments.role': Object.keys(courseRoles),
  'enrolments.status': ['active', 'suspended'],
  'forums.type': Object.keys(forumKinds),
  'grade_categories.aggregation': Object.keys(AGGREGATIONS),
  'question_versions.type': Object.keys(questionTypes),
  'quizzes.grading_method': Object.keys(gradingMethods),
  'quizzes.behaviour': Object.keys(behaviours),
  'quiz_attempts.behaviour': Object.keys(behaviours),
  'quiz_attempts.status': ['in_progress', 'submitted', 'graded', 'abandoned'],
  'record_fields.type': Object.keys(fieldTypes),
  'submissions.status': ['draft', 'submitted', 'marked'],
  'submissions.workflow_state': Object.keys(WORKFLOW),
  'workshops.phase': phases,
  'workshops.strategy': strategies,
}

/** Checks one value of a file against its column, and gives it as the database takes it. Links are checked elsewhere. */
export function checkValue({ name: table, columns }: Table, column: string, value: unknown): string | number | boolean | null {
  const { type, nullable } = columns.get(column) as Column
  if (value === null && nullable) return null
  if (!isGood(`${table}.${column}`, column, type, value)) throw new BadBackup(`This file is damaged or was changed: ${table}.${column} holds a value that is not allowed.`)
  // PHP wrote some of them as 0 and 1.
  if (type === 'boolean') return value === true || value === 1 || value === '1'
  return typeof value === 'string' ? clean(value) : (value as number)
}

function isGood(place: string, column: string, type: string, value: unknown): boolean {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return false
  const allowed = words[place]
  if (allowed) return allowed.includes(value as string)
  // The answer to a question of a feedback can be one word or one number.
  if (isJson(type)) return typeof value === 'string' && isGoodJson(value, place === 'feedback_answers.value')
  if (/(^|_)url$/.test(column)) return value === '' || (typeof value === 'string' && /^https?:\/\/\S+$/i.test(value))
  if (type === 'boolean') return [true, false, 0, 1, '0', '1'].includes(value)
  if (/int/.test(type)) return /^-?\d{1,19}$/.test(String(value))
  if (/numeric|double|real/.test(type)) return typeof value !== 'boolean' && /^-?\d+(\.\d+)?(e[+-]?\d{1,3})?$/i.test(String(value))
  if (/date|time/.test(type)) return typeof value === 'string' && isMoment(value)
  return typeof value !== 'boolean'
}

export const isJson = (type: string): boolean => type === 'json' || type === 'jsonb'

/** 2026-01-05 09:00:00, a day that exists. */
function isMoment(text: string): boolean {
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(text)) return false
  const moment = new Date(`${text.replace(' ', 'T')}Z`)
  return !Number.isNaN(moment.getTime()) && moment.toISOString().startsWith(text.slice(0, 10))
}

function isGoodJson(text: string, anything: boolean): boolean {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return false
  }
  return anything || (typeof value === 'object' && value !== null && hasPlainIds(value))
}

/** Pages use the ids inside a list in names and addresses, so they are plain words here as they are in every editor. */
function hasPlainIds(value: object, depth = 0): boolean {
  if (depth > 100) throw new BadBackup(damaged)
  return Object.entries(value).every(([key, inside]) =>
    typeof inside === 'object' && inside !== null ? hasPlainIds(inside, depth + 1) : key !== 'id' || /^[\w-]{0,64}$/.test(String(inside ?? '')),
  )
}

/** The same value, with every text in it changed. */
export function eachText(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value)
  if (Array.isArray(value)) return value.map((one) => eachText(one, change))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, eachText(one, change)]))
}
