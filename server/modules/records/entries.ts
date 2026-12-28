import { type SqlBool, sql } from 'kysely'
import { pictures, sizeLabel } from '../../../shared/files.ts'
import { type EntryInput, entriesPerPage, entrySchema, hasChoices, isFile, isSeveral, keyOf, type RecordField, readAnswer } from '../../../shared/records.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import { type FileRow, files } from '../../core/files.ts'
import { menu as groupMenu } from '../../core/groups.ts'
import { oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { me } from '../../rights/facts.ts'
import { type Answer, activity as activityRights, allow, isYes, record as rights } from '../../rights/index.ts'
import { failed, groupFor, groupsToAddFor, missingToComplete, openDatabase, openToStaff, type Place, settle } from './database.ts'

// ---- Reading

/** The entries this person may see. Every page and every change looks an entry up through this. group: one of the menu. */
export async function visible(ctx: Context, { activity }: Place, group: number | null = null) {
  const shown = ctx.db.selectFrom('records').where(await rights.visible(ctx, activity))
  // An entry without a group is for everyone.
  return group === null ? shown : shown.where((eb) => eb.or([eb('records.group_id', 'is', null), eb('records.group_id', '=', group)]))
}
type Entries = Awaited<ReturnType<typeof visible>>

const withAuthor = (entries: Entries) =>
  entries.innerJoin('users', 'users.id', 'records.user_id').selectAll('records').select(['users.name as author_name', 'users.avatar_file_id'])
type EntryRow = Awaited<ReturnType<ReturnType<typeof withAuthor>['executeTakeFirstOrThrow']>>

const findEntry = async (ctx: Context, place: Place, entryId: number) =>
  found(await (await visible(ctx, place)).selectAll('records').where('records.id', '=', entryId).executeTakeFirst())

const personOf = (name: string, avatarId: number | null) => ({ name, picture: avatarId === null ? null : files.url({ id: avatarId }) })

/** What stands on the cards of these entries. Asks a few questions for all of them together. */
export async function show(ctx: Context, { activity, set, fields, staff }: Place, rows: EntryRow[]) {
  const ids = rows.map((row) => row.id)
  const [values, stored, comments, contributes] = await Promise.all([
    ctx.db
      .selectFrom('record_values')
      .select(['record_id', 'record_field_id', 'value'])
      .where('record_id', '=', oneOf(ids))
      .where('record_field_id', '=', oneOf(fields.map((field) => field.id)))
      .execute(),
    fields.some(isFile) ? files.of(ctx, 'record', ids) : [],
    set.allows_comments
      ? ctx.db
          .selectFrom('record_comments')
          .select((eb) => ['record_id', eb.fn.countAll<number>().as('number')])
          .where('record_id', '=', oneOf(ids))
          .where('deleted_at', 'is', null)
          .groupBy('record_id')
          .execute()
      : [],
    staff ? true : rights.contribute(ctx, activity).then(isYes),
  ])
  const fieldById = new Map(fields.map((field) => [field.id, field]))
  const valuesOf = Map.groupBy(values, (value) => value.record_id)
  const fileById = new Map(stored.map((file) => [file.id, file]))
  const commentsOf = new Map(comments.map((row) => [row.record_id, row.number]))

  return rows.map((row) => {
    const answers: Record<string, string> = {}
    const attached: Record<string, { name: string; url: string; size: string }> = {}
    for (const { record_field_id, value } of valuesOf.get(row.id) ?? []) {
      const field = fieldById.get(record_field_id) as RecordField
      if (!isFile(field)) answers[keyOf(field)] = value
      const file = isFile(field) ? fileById.get(Number(value)) : undefined
      if (file?.attachable_id === row.id) attached[keyOf(field)] = { name: file.name, url: files.url(file), size: sizeLabel(file.size) }
    }
    return {
      id: row.id,
      author: personOf(row.author_name, row.avatar_file_id),
      created_at: row.created_at,
      changed_at: row.updated_at !== null && row.created_at !== null && row.updated_at > row.created_at ? row.updated_at : null,
      isApproved: row.is_approved,
      // The rule of rights/record.ts, whose parts were asked for once above.
      canChange: staff || (contributes && row.user_id === me(ctx) && (!set.needs_approval || !row.is_approved || set.edit_approved)),
      answers,
      files: attached,
      comments: commentsOf.get(row.id) ?? 0,
    }
  })
}
export type Entry = Awaited<ReturnType<typeof show>>[number]

const reasonOf = (answer: Answer): string | null => (typeof answer === 'object' ? answer.no : null)

/** What the list and the single view have in common. */
async function around(ctx: Context, { activity, set, fields, staff }: Place) {
  const create = await rights.create(ctx, activity)
  return {
    fields,
    staff,
    canAdd: isYes(create) && fields.length > 0,
    refusal: reasonOf(create),
    needsApproval: set.needs_approval,
    allowsComments: set.allows_comments,
  }
}

export type ListInput = {
  search: string
  /** A field id as text, or added, changed or author. Empty: what the teacher chose. */
  sort: string
  dir: 'asc' | 'desc' | null
  /** Only entries that wait for approval. For staff. */
  waiting: boolean
  /** Text to find in one field, by keyOf(). */
  filters: Record<string, string>
  group: number | null
  page: number
}

export async function readList(ctx: Context, place: Place, input: ListInput) {
  const { activity, set, fields, staff } = place
  const menu = await groupMenu(ctx, activity)
  const group = menu?.groups.find((one) => one.id === input.group)?.id ?? null
  const all = await visible(ctx, place, group)
  const waiting =
    staff && set.needs_approval
      ? (
          await all
            .select((eb) => eb.fn.countAll<number>().as('number'))
            .where('records.is_approved', '=', false)
            .executeTakeFirstOrThrow()
        ).number
      : 0

  const sort = [input.sort, set.sort_by].find((one) => isSort(fields, one)) ?? 'added'
  const dir = input.dir ?? (set.sort_descending ? 'desc' : 'asc')
  const rows = searched(staff && input.waiting ? all.where('records.is_approved', '=', false) : all, fields, input)
  const { total } = await rows.select((eb) => eb.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
  const page = Math.min(input.page, Math.max(1, Math.ceil(total / entriesPerPage)))
  const entries = await withAuthor(rows)
    .orderBy(orderOf(fields, sort), dir)
    .orderBy('records.id', dir)
    .limit(entriesPerPage)
    .offset((page - 1) * entriesPerPage)
    .execute()

  return {
    ...(await around(ctx, place)),
    canSetUp: isYes(await activityRights.update(ctx, activity)),
    template: set.list_template,
    missingToView: await rights.missingToView(ctx, activity.id),
    missingToComplete: await missingToComplete(ctx, place),
    ...{ menu, group, waiting, sort, dir, page, total },
    entries: await show(ctx, place, entries),
  }
}

/** Files have no words to look for. */
const readable = (fields: RecordField[]) => fields.filter((field) => !isFile(field))

function searched(entries: Entries, fields: RecordField[], { search, filters }: Pick<ListInput, 'search' | 'filters'>): Entries {
  const words = search.trim()
  const ids = readable(fields).map((field) => field.id)
  let rows = entries
  if (words !== '') {
    rows = rows.where((eb) =>
      eb.or([
        eb.exists(
          eb
            .selectFrom('record_values')
            .select('id')
            .whereRef('record_id', '=', 'records.id')
            .where('record_field_id', '=', oneOf(ids))
            .where(contains('record_values.value', words)),
        ),
        eb.exists(eb.selectFrom('users').select('id').whereRef('users.id', '=', 'records.user_id').where(contains('users.name', words))),
      ]),
    )
  }
  for (const field of readable(fields)) {
    const find = filters[keyOf(field)]?.trim()
    if (!find) continue
    const answers = isAnswer(field, find)
    rows = rows.where((eb) =>
      eb.exists(eb.selectFrom('record_values').select('id').whereRef('record_id', '=', 'records.id').where('record_field_id', '=', field.id).where(answers)),
    )
  }
  return rows
}

function isAnswer(field: RecordField, find: string) {
  // The quotes around it are part of what is stored, so "Red" does not find "Dark red".
  if (isSeveral(field)) return contains('record_values.value', JSON.stringify(find))
  if (!hasChoices(field.type) && field.type !== 'date' && field.type !== 'number') return contains('record_values.value', find)
  // As it is stored: 9.0 finds 9.
  const read = readAnswer(field, find)
  return sql<SqlBool>`record_values.value = ${('value' in read && read.value) || find}`
}

export const isSort = (fields: RecordField[], sort: string): boolean => ['added', 'changed', 'author'].includes(sort) || readable(fields).some((field) => String(field.id) === sort)

function orderOf(fields: RecordField[], sort: string) {
  if (sort === 'author') return sql`users.name`
  if (sort === 'changed') return sql`records.updated_at`
  const field = fields.find((one) => String(one.id) === sort)
  if (!field) return sql`records.created_at`
  // max() makes a row for an entry without an answer, too, which counts as lowest. A restored backup may hold a word where a number belongs.
  const value =
    field.type === 'number'
      ? sql`coalesce(max(case when value ~ '^-?[0-9]{1,15}([.][0-9]{1,8})?$' then value::numeric end), -1000000000000000)`
      : sql`coalesce(max(lower(value)), '')`
  return sql`(select ${value} from record_values where record_id = records.id and record_field_id = ${field.id})`
}

/** One entry with its comments and the way to its neighbours. Without an id the newest one. */
export async function readSingle(ctx: Context, place: Place, entryId: number | null) {
  const all = await visible(ctx, place)
  const row = await withAuthor(all)
    .$if(entryId !== null, (query) => query.where('records.id', '=', entryId))
    .orderBy('records.id', 'desc')
    .limit(1)
    .executeTakeFirst()
  if (!row && entryId !== null) missing()
  const page = { ...(await around(ctx, place)), template: place.set.single_template }
  if (!row) return { ...page, entry: null, older: null, newer: null, canComment: false, comments: [] }

  const [[entry], beside, canComment] = await Promise.all([
    show(ctx, place, [row]),
    all
      .select((eb) => [
        eb.fn.max<number | null>('records.id').filterWhere('records.id', '<', row.id).as('older'),
        eb.fn.min<number | null>('records.id').filterWhere('records.id', '>', row.id).as('newer'),
      ])
      .executeTakeFirstOrThrow(),
    rights.comment(ctx, row).then(isYes),
  ])
  return { ...page, entry: entry as Entry, ...beside, canComment, comments: place.set.allows_comments ? await readComments(ctx, place, row.id, canComment) : [] }
}

async function readComments(ctx: Context, { staff }: Place, recordId: number, canComment: boolean) {
  const rows = await ctx.db
    .selectFrom('record_comments')
    .innerJoin('users', 'users.id', 'record_comments.user_id')
    .select(['record_comments.id', 'record_comments.user_id', 'body', 'record_comments.created_at', 'users.name', 'users.avatar_file_id'])
    .where('record_id', '=', recordId)
    .where('record_comments.deleted_at', 'is', null)
    .orderBy('record_comments.id')
    .execute()
  return rows.map(({ id, body, created_at, user_id, name, avatar_file_id }) => ({
    ...{ id, body, created_at },
    author: personOf(name, avatar_file_id),
    canDelete: staff || (canComment && user_id === me(ctx)),
  }))
}

/** For adding an entry, or changing this one. */
export async function readForm(ctx: Context, place: Place, entryId: number | null) {
  const record =
    entryId === null
      ? null
      : found(
          await withAuthor(await visible(ctx, place))
            .where('records.id', '=', entryId)
            .executeTakeFirst(),
        )
  allow(await (record ? rights.update(ctx, record) : rights.create(ctx, place.activity)))
  const [entry] = record ? await show(ctx, place, [record]) : []
  return {
    fields: place.fields,
    staff: place.staff,
    groups: await groupsToAddFor(ctx, place, record),
    entry: record && entry ? { id: record.id, group: record.group_id, answers: entry.answers, files: entry.files } : null,
  }
}

// ---- Changing

/** Adds an entry, or changes the given one. input: what the entry form sent, which only the fields of this database can check. */
export function save(ctx: PersonContext, activityId: number, entryId: number | null, input: unknown): Promise<{ id: number; isApproved: boolean }> {
  return inTransaction(ctx, async (ctx) => {
    const place = await openDatabase(ctx, activityId, true)
    const { set, fields, staff } = place
    const record = entryId === null ? null : await findEntry(ctx, place, entryId)
    // The limit for students is part of it, and nobody else adds anything until this one is in.
    allow(await (record ? rights.update(ctx, record) : rights.create(ctx, place.activity)))

    const old = record ? await oldFiles(ctx, record.id, fields) : new Map<string, FileRow>()
    const given = entrySchema(fields, [...old.keys()]).safeParse(input)
    if (!given.success) return failed(given.error)
    const group_id = await groupFor(ctx, place, record, given.data.group)

    const now = new Date()
    // A change by a student has to be approved again. Staff who correct an entry do not approve it by accident.
    const isApproved = record && staff ? record.is_approved : staff || !set.needs_approval
    const change = { group_id, is_approved: isApproved, updated_at: now }
    const { id } = record
      ? await ctx.db.updateTable('records').set(change).where('id', '=', record.id).returning('id').executeTakeFirstOrThrow()
      : await ctx.db
          .insertInto('records')
          .values({ ...change, activity_id: activityId, user_id: me(ctx), created_at: now })
          .returning('id')
          .executeTakeFirstOrThrow()

    // A field that came after the form was opened is not in it, and its answer stays.
    const sent = (input as EntryInput).values
    const answers = new Map<number, string | null>(
      readable(fields).flatMap((field) => (Object.hasOwn(sent, keyOf(field)) ? [[field.id, given.data.values[keyOf(field)] ?? null] as const] : [])),
    )
    const course = await ctx.db.selectFrom('courses').select('max_upload_mb').where('id', '=', place.activity.course_id).executeTakeFirstOrThrow()
    for (const field of fields.filter(isFile)) {
      const key = keyOf(field)
      const { upload, remove } = given.data.files[key] as { upload: string | null; remove: boolean }
      if (upload === null && !remove) continue
      const only = field.type === 'picture' ? pictures : undefined
      const file = upload === null ? null : await files.store(ctx, { to: ['record', id], collection: 'record', upload, course, only, field: `files.${key}.upload` })
      const gone = old.get(key)
      if (gone) await files.remove(ctx, gone)
      answers.set(field.id, file && String(file.id))
    }
    const empty = [...answers].flatMap(([fieldId, value]) => (value === null ? fieldId : []))
    await ctx.db.deleteFrom('record_values').where('record_id', '=', id).where('record_field_id', '=', oneOf(empty)).execute()
    await writeAnswers(
      ctx,
      [...answers].flatMap(([record_field_id, value]) => (value === null ? [] : { record_id: id, record_field_id, value })),
    )
    await settle(ctx, place, [record?.user_id ?? me(ctx)])
    return { id, isApproved }
  })
}

async function oldFiles(ctx: Context, recordId: number, fields: RecordField[]): Promise<Map<string, FileRow>> {
  const fieldIds = fields.filter(isFile).map((field) => field.id)
  if (fieldIds.length === 0) return new Map()
  const [values, stored] = await Promise.all([
    ctx.db.selectFrom('record_values').select(['record_field_id', 'value']).where('record_id', '=', recordId).where('record_field_id', '=', oneOf(fieldIds)).execute(),
    files.of(ctx, 'record', recordId),
  ])
  return new Map(
    values.flatMap(({ record_field_id, value }) => {
      const file = stored.find((one) => one.id === Number(value))
      return file ? [[keyOf({ id: record_field_id }), file] as const] : []
    }),
  )
}

export type NewAnswer = { record_id: number; record_field_id: number; value: string }

export async function writeAnswers(ctx: Context, answers: NewAnswer[]): Promise<void> {
  const now = new Date()
  // One statement takes 65,535 values.
  for (let from = 0; from < answers.length; from += 5000) {
    await ctx.db
      .insertInto('record_values')
      .values(answers.slice(from, from + 5000).map((answer) => ({ ...answer, created_at: now, updated_at: now })))
      .onConflict((conflict) => conflict.columns(['record_id', 'record_field_id']).doUpdateSet((eb) => ({ value: eb.ref('excluded.value'), updated_at: now })))
      .execute()
  }
}

/** Those of the chosen entries that this person may see. 404 when that is none. */
async function chosen(ctx: Context, place: Place, entryIds: number[]) {
  const rows = await (await visible(ctx, place)).selectAll('records').where('records.id', '=', oneOf(entryIds)).orderBy('records.id').execute()
  return rows.length > 0 ? rows : missing()
}
const idsOf = (rows: { id: number }[]) => rows.map((row) => row.id)

/** Not a change of the entry itself, so its time stays. */
export const approve = (ctx: Context, activityId: number, entryIds: number[], on: boolean): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const place = await openToStaff(ctx, activityId, true)
    const rows = await chosen(ctx, place, entryIds)
    await ctx.db
      .updateTable('records')
      .set({ is_approved: on })
      .where('id', '=', oneOf(idsOf(rows)))
      .execute()
  })

export const remove = (ctx: Context, activityId: number, entryIds: number[]): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const place = await openDatabase(ctx, activityId, true)
    const rows = await chosen(ctx, place, entryIds)
    for (const row of rows) allow(await rights.delete(ctx, row))
    await ctx.db
      .updateTable('records')
      .set({ deleted_at: new Date() })
      .where('id', '=', oneOf(idsOf(rows)))
      .execute()
    for (const row of rows) await audit(ctx, 'record.removed', { subject: ['record', row.id], courseId: place.activity.course_id, data: { user_id: row.user_id } })
    await settle(ctx, place, [...new Set(rows.map((row) => row.user_id))])
  })

export async function addComment(ctx: Context, activityId: number, entryId: number, body: string): Promise<void> {
  const record = await findEntry(ctx, await openDatabase(ctx, activityId), entryId)
  allow(await rights.comment(ctx, record))
  await ctx.db
    .insertInto('record_comments')
    .values({ record_id: record.id, user_id: me(ctx), body, created_at: new Date(), updated_at: new Date() })
    .execute()
}

export async function removeComment(ctx: Context, activityId: number, entryId: number, commentId: number): Promise<void> {
  const record = await findEntry(ctx, await openDatabase(ctx, activityId), entryId)
  const comment = found(
    await ctx.db.selectFrom('record_comments').selectAll().where('id', '=', commentId).where('record_id', '=', record.id).where('deleted_at', 'is', null).executeTakeFirst(),
  )
  allow(await rights.deleteComment(ctx, record, comment))
  await ctx.db.updateTable('record_comments').set({ deleted_at: new Date() }).where('id', '=', comment.id).execute()
}

/** Deletes every entry for good, also those deleted before, for "Reset course". */
export async function erase(ctx: Context, activityId: number): Promise<void> {
  while (true) {
    const rows = await ctx.db.selectFrom('records').select('id').where('activity_id', '=', activityId).orderBy('id').limit(200).execute()
    if (rows.length === 0) return
    const ids = idsOf(rows)
    await files.remove(ctx, ...(await files.of(ctx, 'record', ids)))
    await ctx.db.deleteFrom('record_values').where('record_id', '=', oneOf(ids)).execute()
    await ctx.db.deleteFrom('record_comments').where('record_id', '=', oneOf(ids)).execute()
    await ctx.db.deleteFrom('records').where('id', '=', oneOf(ids)).execute()
  }
}
