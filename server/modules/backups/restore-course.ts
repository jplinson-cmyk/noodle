import { randomUUID } from 'node:crypto'
import { sql } from 'kysely'
import type { RestoreNotes } from '../../../shared/backups.ts'
import { type CompletionCriteria, restrictionSet } from '../../../shared/course.ts'
import { allowed, endingOf } from '../../../shared/files.ts'
import { hasChoices, type RecordField, readAnswer, severalIn } from '../../../shared/records.ts'
import { activityTypes, type Course, completionChoices } from '../../core/activities.ts'
import type { Kind } from '../../core/audit.ts'
import { cleanRestrictions, remapRestrictions, restrictionsForForm } from '../../core/availability.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { typeOf } from '../../core/file-type.ts'
import { files, limitMb } from '../../core/files.ts'
import { beginOutline } from '../../core/outline.ts'
import type { User } from '../../core/session.ts'
import { oneOf } from '../../core/standing.ts'
import { type CourseRole, enrolment, isYes, managesSite } from '../../rights/index.ts'
import { relinked } from '../courses/copy-rows.ts'
import { freeCode } from '../courses/courses.ts'
import { type Archive, BadBackup, damaged, type FileRow } from './archive.ts'
import { checkValue, eachText, isJson, kindOf, mustLead, type Table, tablesOf } from './tables.ts'

/**
 * Makes a new course from a backup. Existing rows are never changed.
 *
 * Every value may be forged. Ids in the file only link its own rows to each other: each row gets a new id, and a link to anything
 * else is refused. People are matched by email to accounts that exist here; no account is ever made.
 */

type Values = Record<string, unknown>
/** The worker does it in the name of a person, who has no session there. */
export type AsPerson = Context & { user: User }
export type NewCourse = { title: string; code: string; category_id: number }
type Restore = {
  ctx: AsPerson
  archive: Archive
  tables: Map<string, Table>
  /** table => [id in the file => new id] */
  maps: Map<string, Map<number, number>>
  /** Links to rows that come later, by 'table.column'. */
  late: Map<string, { id: number; to: string; old: number }[]>
  /** Texts that may hold addresses of this course, by 'table.column'. */
  texts: Map<string, number[]>
  /** The restored fields of databases, because answers have to pass their rules. */
  fields: Map<number, RecordField>
  roles: Map<string, boolean>
  notes: RestoreNotes
}

/** Ask for the right first: course.create. Everything or nothing. */
export async function restoreCourse(ctx: AsPerson, archive: Archive, as: NewCourse, people: boolean): Promise<{ course: Course; notes: RestoreNotes }> {
  const withPeople = people && archive.manifest.people && managesSite(ctx.user)
  try {
    return await freeCode(() =>
      inTransaction(ctx, async (ctx) => {
        const restore: Restore = {
          ctx,
          archive,
          tables: new Map((await tablesOf(ctx, withPeople)).map((table) => [table.name, table])),
          maps: new Map([['users', new Map()]]),
          late: new Map(),
          texts: new Map(),
          fields: new Map(),
          roles: new Map(),
          notes: { missing_people: 0, missing_files: 0, check: [], checks: 0 },
        }
        if (withPeople) await matchPeople(restore)
        const course = await run(restore, as)
        const { notes } = restore
        return { course, notes: { ...notes, check: notes.check.slice(0, 20), checks: notes.check.length } }
      }),
    )
  } catch (error) {
    // Group 22 of PostgreSQL: a value does not fit its column, such as a title of 300 letters.
    throw String((error as { code?: unknown }).code).startsWith('22') ? new BadBackup(damaged, { cause: error }) : error
  }
}

async function run(restore: Restore, as: NewCourse): Promise<Course> {
  const { ctx, archive, tables, maps } = restore
  const course = tables.get('courses') as Table
  // One file, one course.
  for await (const [row] of archive.rows('courses')) {
    if (row) await addRows(restore, course, [row], as)
    break
  }
  const courseId = newCourse(restore)
  for (const table of tables.values()) {
    if (table !== course) for await (const rows of archive.rows(table.name)) await addRows(restore, table, rows)
  }
  await linkLate(restore)
  if (!maps.get('sections')?.size) await beginOutline(ctx, courseId, 0)
  await addFiles(restore)
  await relinkTexts(restore)
  await relinkLists(restore)
  await checkRestrictions(restore, courseId)
  await finishCourse(restore, courseId)
  await checkActivities(restore, courseId)
  return found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', courseId).executeTakeFirst())
}

const newCourse = ({ maps }: Restore): number => {
  const [id] = maps.get('courses')?.values() ?? []
  if (id === undefined) throw new BadBackup(damaged)
  return id
}
const isId = (value: unknown): value is number => Number.isSafeInteger(value)
const chunks = <One>(list: One[]): One[][] => Array.from({ length: Math.ceil(list.length / 500) }, (_, i) => list.slice(i * 500, i * 500 + 500))

async function matchPeople({ ctx, archive, maps, notes }: Restore): Promise<void> {
  for await (const rows of archive.rows('users')) {
    const asked = rows.flatMap(({ id, email }) => (isId(id) && typeof email === 'string' ? [{ id, email: email.toLowerCase() }] : []))
    // An address that nobody has confirmed can belong to somebody else.
    const here = await ctx.db
      .selectFrom('users')
      .select(['id', 'email'])
      .where(sql<boolean>`email = any(${asked.map((one) => one.email)}::text[])`)
      .where('erased_at', 'is', null)
      .where((is) => is.or([is('email_verified_at', 'is not', null), is('first_login_at', 'is', null)]))
      .execute()
    const known = new Map(here.map((user) => [user.email.toLowerCase(), user.id]))
    for (const { id, email } of asked) if (known.has(email)) maps.get('users')?.set(id, known.get(email) as number)
    notes.missing_people += rows.length - asked.filter((one) => known.has(one.email)).length
  }
}

// ---- Rows

async function addRows(restore: Restore, table: Table, rows: FileRow[], as?: NewCourse): Promise<void> {
  const { ctx, maps, texts } = restore
  const { name, columns } = table
  const hasId = columns.has('id')
  if (!maps.has(name)) maps.set(name, new Map())
  const own = maps.get(name) as Map<number, number>
  const ids = hasId
    ? (await sql<{ id: number }>`select nextval(pg_get_serial_sequence(${name}, 'id')) as id from generate_series(1, ${rows.length}::int)`.execute(ctx.db)).rows
        .map((row) => row.id)
        .sort((a, b) => a - b)
    : []

  const added: Values[] = []
  for (const row of rows) {
    const id = ids[added.length]
    const values = await readRow(restore, table, row, id, as)
    if (!values) continue
    added.push(hasId ? { ...values, id } : values)
    if (hasId && isId(row.id)) own.set(row.id, id as number)
    const key = (hasId ? id : values.activity_id) as number
    for (const [column, value] of Object.entries(values)) {
      if (typeof value === 'string' && /\/(files|activities|courses)\//.test(value.replaceAll('\\', ''))) push(texts, `${name}.${column}`, key)
    }
  }
  // As many values as one question takes.
  const most = Math.min(500, Math.floor(60_000 / columns.size))
  for (let at = 0; at < added.length; at += most) {
    await ctx.db
      .insertInto(name as 'pages')
      .values(added.slice(at, at + most) as never)
      .execute()
  }
}

const push = <Value>(map: Map<string, Value[]>, key: string, value: Value) => {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/** The row as it goes into the database, or null when it cannot stand without something that is gone. */
async function readRow(restore: Restore, table: Table, row: FileRow, id: number | undefined, as?: NewCourse): Promise<Values | null> {
  const { maps } = restore
  const { name, columns, links } = table
  const fixed = { ...fixedValues(restore, name, row), ...as }
  const values: Values = {}
  const late: { column: string; to: string; old: number }[] = []

  for (const [column, { nullable }] of columns) {
    // A column newer than the file keeps its start value.
    if (column === 'id' || column in fixed || !Object.hasOwn(row, column)) continue
    const old = row[column]
    const to = links.get(column)
    if (to === undefined) {
      values[column] = checkValue(table, column, old)
      continue
    }
    // Whatever leads to a course leads to the new one.
    const next = to === 'courses' && maps.has('courses') ? newCourse(restore) : isId(old) ? maps.get(to)?.get(old) : undefined
    if (next === undefined && old !== null) {
      if (!nullable || mustLead.has(`${name}.${column}`)) return null
      if (isId(old) && restore.tables.has(to)) late.push({ column, to, old })
    }
    if (next === undefined && !nullable) return null
    values[column] = next ?? null
  }

  if (name === 'enrolments' && !(await mayGive(restore, (values.role ?? 'student') as CourseRole))) return null
  if (name === 'record_values' && !isAnswer(restore, values)) return null
  if (name === 'record_fields') {
    // Pages print the choices one by one, so they are a list of texts here as they are in the editor.
    const type = values.type as RecordField['type']
    const choices = hasChoices(type) ? severalIn(values.choices as string | null) : null
    values.choices = choices && JSON.stringify(choices)
    restore.fields.set(id as number, { id: id as number, type, name: String(values.name ?? ''), description: null, is_required: values.is_required === true, choices })
  }
  // Whose page it is stands there a second time as text, and that text decides who may read it.
  if (name === 'wiki_pages') values.space = values.user_id ? `u${values.user_id}` : values.group_id ? `g${values.group_id}` : 'all'

  const whole = { ...values, ...fixed }
  for (const { column, to, old } of late) push(restore.late, `${name}.${column}`, { id: (id ?? (whole as Values).activity_id) as number, to, old })
  return whole
}

/** Values that this site decides, whatever the file says. */
function fixedValues(restore: Restore, table: string, row: FileRow): Values {
  switch (table) {
    // A draft nobody can join, until somebody has looked at it.
    case 'courses':
      return { is_published: false, self_enrolment: false, hidden_by_category: false, id_number: null, created_at: new Date(), updated_at: new Date(), deleted_at: null }
    // Any other type would reach people outside the course.
    case 'calendar_events':
      return { type: 'course', user_id: restore.ctx.user.id, subscription_id: null }
    // Without its secret a tool cannot be used, so it waits for somebody to set it up.
    case 'lti_tools':
      return { course_id: newCourse(restore), client_id: randomUUID(), is_enabled: false }
    case 'scales':
      return { course_id: newCourse(restore) }
    case 'enrolments':
      return { method: 'manual', method_id: null, method_enabled: true, ...([false, 0, '0'].includes(row.method_enabled as never) && { status: 'suspended' }) }
    default:
      return {}
  }
}

async function mayGive(restore: Restore, role: CourseRole): Promise<boolean> {
  const { ctx, roles } = restore
  if (!roles.has(role)) {
    const course = found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', newCourse(restore)).executeTakeFirst())
    roles.set(role, isYes(await enrolment.create(ctx, course, role)))
  }
  return roles.get(role) as boolean
}

/**
 * Entries sort by numbers and show web addresses as links, so these answers must pass the rules of the entry form. Choices are
 * not among them: a teacher may have taken one off the list since, and severalIn() reads any answer.
 */
function isAnswer({ fields }: Restore, values: Values): boolean {
  const field = fields.get(values.record_field_id as number)
  if (!field || !['number', 'date', 'url', 'location'].includes(field.type) || values.value == null) return true
  const read = readAnswer(field, String(values.value))
  if (!('value' in read) || read.value === null) return false
  values.value = read.value
  return true
}

// ---- Links, files and texts

async function linkLate({ ctx, late, maps, tables }: Restore): Promise<void> {
  for (const [place, links] of late) {
    const [table, column] = place.split('.') as [string, string]
    const key = tables.get(table)?.columns.has('id') ? 'id' : 'activity_id'
    const ready = links.map(({ id, to, old }) => ({ id, value: maps.get(to)?.get(old) })).filter((link) => link.value !== undefined)
    if (ready.length > 0)
      await sql`update ${sql.table(table)} t set ${sql.ref(column)} = link.value
        from unnest(${ready.map((link) => link.id)}::bigint[], ${ready.map((link) => link.value)}::bigint[]) as link(id, value) where t.${sql.ref(key)} = link.id`.execute(ctx.db)
  }
}

/** Reads a column of these rows and writes back what is different. ids: of the row, or of its activity when the table has no number of its own. */
async function rewrite({ ctx, tables }: Restore, name: string, column: string, ids: number[], change: (value: any, id: number) => unknown): Promise<void> {
  const table = tables.get(name)
  if (!table) return
  const key = table.columns.has('id') ? 'id' : 'activity_id'
  const { type } = table.columns.get(column) as { type: string }
  const text = (value: unknown) => (isJson(type) ? JSON.stringify(value) : String(value))
  for (const some of chunks(ids)) {
    const { rows } = await sql<{ id: number; value: unknown }>`select ${sql.ref(key)} as id, ${sql.ref(column)} as value
      from ${sql.table(name)} where ${sql.ref(key)} = ${oneOf(some)} and ${sql.ref(column)} is not null`.execute(ctx.db)
    const changed = rows.map(({ id, value }) => ({ id, old: text(value), value: text(change(value, id)) })).filter((row) => row.value !== row.old)
    if (changed.length > 0)
      await sql`update ${sql.table(name)} t set ${sql.ref(column)} = next.value::${sql.raw(type)}
        from unnest(${changed.map((row) => row.id)}::bigint[], ${changed.map((row) => row.value)}::text[]) as next(id, value) where t.${sql.ref(key)} = next.id`.execute(ctx.db)
  }
}

/** One at a time: each is a file on the disk, too. */
async function addFiles({ ctx, archive, maps, tables, notes }: Restore): Promise<void> {
  // Never those of a person: that would put files among somebody's private ones.
  const owners = new Map([...tables.keys()].map((table) => [kindOf(table), table]))
  const most = (await limitMb(ctx)) * 1024 ** 2
  maps.set('files', new Map())
  for await (const rows of archive.rows('files')) {
    for (const { id, attachable_type, attachable_id, collection, folder, name, uploaded_by } of rows) {
      const owner = isId(attachable_id) ? maps.get(owners.get(String(attachable_type)) ?? '')?.get(attachable_id) : undefined
      if (owner === undefined || !isId(id) || typeof name !== 'string' || typeof collection !== 'string' || !/^[a-z_]{1,30}$/.test(collection)) continue
      const content = allowed.includes(endingOf(name)) ? await archive.file(id, most) : null
      // Too large, or not an allowed type any more.
      if (!content || typeOf(content.subarray(0, 4096), name) === null) {
        notes.missing_files++
        continue
      }
      const file = await files.write(ctx, {
        to: [attachable_type as Kind, owner],
        collection,
        folder: typeof folder === 'string' && !folder.includes('..') && /^[^\\\x00-\x1f]{1,255}$/.test(folder) ? folder.replace(/^\/+|\/+$/g, '') : null,
        name,
        content,
        by: (isId(uploaded_by) && maps.get('users')?.get(uploaded_by)) || ctx.user.id,
      })
      maps.get('files')?.set(id, file.id)
    }
  }
}

/** Pictures and links inside texts still have the old addresses. */
async function relinkTexts(restore: Restore): Promise<void> {
  for (const [place, ids] of restore.texts) {
    const [table, column] = place.split('.') as [string, string]
    await rewrite(restore, table, column, ids, (value) => eachText(value, (text) => relinked(restore.maps, text)))
  }
}

/** Ids inside lists and answers: lesson jumps, the order of a database, the files of its entries. */
async function relinkLists(restore: Restore): Promise<void> {
  const { ctx, maps, fields } = restore
  const newOf = (table: string) => maps.get(table) ?? new Map<number, number>()
  const all = (table: string) => [...newOf(table).values()]
  const several = (table: string) => (list: unknown) => (Array.isArray(list) ? list.flatMap((id) => newOf(table).get(id) ?? []) : [])

  await rewrite(restore, 'lesson_pages', 'answers', all('lesson_pages'), (answers) =>
    Array.isArray(answers)
      ? answers.map((answer) => (/^\d+$/.test(String(answer?.jump)) ? { ...answer, jump: String(newOf('lesson_pages').get(Number(answer.jump)) ?? 'next') } : answer))
      : [],
  )
  await rewrite(restore, 'record_sets', 'sort_by', all('activities'), (sort) => (/^\d+$/.test(sort) ? (newOf('record_fields').get(Number(sort)) ?? 'added') : sort))
  await rewrite(restore, 'enrolments', 'completed_activity_ids', all('enrolments'), several('activities'))
  await rewrite(restore, 'submissions', 'confirmed_by', all('submissions'), several('users'))

  // The answer to a picture or file field is the number of the file. Without its file it is no answer.
  const withFile = [...fields.values()].filter(({ type }) => type === 'picture' || type === 'file').map((field) => field.id)
  if (withFile.length === 0 || !restore.tables.has('record_values')) return
  const { rows } = await sql<{ id: number }>`select id from record_values where record_field_id = ${oneOf(withFile)}`.execute(ctx.db)
  const ids = rows.map((row) => row.id)
  await rewrite(restore, 'record_values', 'value', ids, (value) => newOf('files').get(Number(value)) ?? '')
  await ctx.db.deleteFrom('record_values').where('id', '=', oneOf(ids)).where('value', '=', '').execute()
}

// ---- What the forms would have checked

/** The forms ask a few questions each time, and this is work in the background: one at a time will do. */
async function checkRestrictions({ ctx, maps, notes }: Restore, courseId: number): Promise<void> {
  const of = (table: string) => maps.get(table) ?? new Map<number, number>()
  const ids = { activities: of('activities'), items: of('grade_items'), groups: of('groups'), groupings: of('groupings') }
  for (const table of ['sections', 'activities'] as const) {
    const rows = await ctx.db.selectFrom(table).select(['id', 'title', 'availability']).where('course_id', '=', courseId).where('availability', 'is not', null).execute()
    for (const { id, title, availability } of rows) {
      const rules = await readRules(ctx, courseId, availability, ids, table === 'activities' ? id : undefined)
      // Dropping a rule would open it to everybody, so it stays shut until somebody has looked.
      const change = rules === undefined ? { availability: null, is_visible: false } : { availability: rules && JSON.stringify(rules) }
      if (rules === undefined) notes.check.push(title)
      await ctx.db.updateTable(table).set(change).where('id', '=', id).execute()
    }
  }
}

/** The rules with their new ids, or undefined when they are no good. */
async function readRules(ctx: Context, courseId: number, stored: unknown, ids: Parameters<typeof remapRestrictions>[1], selfId?: number) {
  let form: unknown
  try {
    form = await restrictionsForForm(ctx, remapRestrictions(stored as never, ids))
  } catch (error) {
    // Not the shape of restrictions at all.
    if (error instanceof TypeError || error instanceof RangeError) return undefined
    throw error
  }
  const checked = restrictionSet.safeParse(form)
  if (!checked.success) return undefined
  return cleanRestrictions(ctx, courseId, checked.data, selfId).catch((error) => (isRefusal(error) ? undefined : Promise.reject(error)))
}
const isRefusal = (error: { code?: string }) => error.code === 'BAD_REQUEST'

/** What the course itself says about its content. */
async function finishCourse({ ctx, maps }: Restore, courseId: number): Promise<void> {
  const { format_options, completion_criteria } = await ctx.db
    .selectFrom('courses')
    .select(['format_options', 'completion_criteria'])
    .where('id', '=', courseId)
    .executeTakeFirstOrThrow()
  const activities = maps.get('activities') ?? new Map<number, number>()
  const { layout, activity_id } = (format_options ?? {}) as { layout?: unknown; activity_id?: unknown }
  const options = { ...(layout === 'one' && { layout }), ...(isId(activity_id) && activities.has(activity_id) && { activity_id: activities.get(activity_id) }) }
  const criteria = completion_criteria ? readCriteria(completion_criteria as Values, activities) : null
  await ctx.db
    .updateTable('courses')
    .set({ format_options: Object.keys(options).length > 0 ? JSON.stringify(options) : null, completion_criteria: criteria && JSON.stringify(criteria) })
    .where('id', '=', courseId)
    .execute()
}

function readCriteria({ match, activities: chosen, date, grade, self }: Values, activities: Map<number, number>): CompletionCriteria {
  const which = (value: unknown) => (value === 'any' ? 'any' : 'all')
  const list = chosen && typeof chosen === 'object' ? (chosen as { match?: unknown; ids?: unknown }) : null
  // Noodle 1 also wrote it without a zone. It is always UTC.
  const day = typeof date === 'string' ? new Date(/Z$|[+-]\d\d:?\d\d$/.test(date) ? date : `${date.replace(' ', 'T')}Z`) : null
  const percent = grade === null || grade === undefined || grade === '' ? Number.NaN : Number(grade)
  return {
    match: which(match),
    ...(list && { activities: { match: which(list.match), ids: Array.isArray(list.ids) ? list.ids.flatMap((id) => activities.get(id) ?? []) : null } }),
    ...(day && !Number.isNaN(day.getTime()) && { date: day.toISOString().replace(/\.\d+Z$/, 'Z') }),
    ...(Number.isFinite(percent) && { grade: Math.min(100, Math.max(0, percent)) }),
    ...(Boolean(self) && { self: true }),
  }
}

/** The rules of the settings form apply to a file, too. What breaks them is hidden and named, so staff can put it right. */
async function checkActivities({ ctx, notes }: Restore, courseId: number): Promise<void> {
  const types = activityTypes()
  const list = await ctx.db.selectFrom('activities').selectAll().where('course_id', '=', courseId).orderBy('id').execute()
  for (const activity of list) {
    const type = types.get(activity.type)
    const change = (values: { deleted_at?: Date; is_visible?: boolean; completion_rule?: string }) => {
      notes.check.push(activity.title)
      return ctx.db.updateTable('activities').set(values).where('id', '=', activity.id).execute()
    }
    if (!type) {
      // Made with an add-on that this site does not have.
      await change({ deleted_at: new Date() })
      continue
    }
    const { success: good } = await type.settings.safeParseAsync({ ...type.defaults, ...(await type.load(ctx, activity)) })
    if (!good) await change({ is_visible: false })
    else if (!completionChoices(type).includes(activity.completion_rule as never)) await change({ is_visible: false, completion_rule: 'none' })
  }
}
