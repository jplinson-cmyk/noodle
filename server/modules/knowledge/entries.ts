import { type SqlBool, sql } from 'kysely'
import { type EntryValues, type GlossaryFormat, maxFiles, namesAuthors } from '../../../shared/knowledge.ts'
import { letterOf, squish } from '../../../shared/knowledge-text.ts'
import type { Activity } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import * as completion from '../../core/completion.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found, refuse } from '../../core/errors.ts'
import { files, limitMb } from '../../core/files.ts'
import { oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { me } from '../../rights/facts.ts'
import { type Answer, allow, isYes, glossaryEntry as rights } from '../../rights/index.ts'
import { courseOf, personOf } from './common.ts'
import { openGlossary, type Place, readCategories } from './glossary.ts'

// ---- Reading

/** What this person may read: approved entries and their own. Staff read all of them. */
function visible(ctx: Context, { activity, staff }: Place) {
  const entries = ctx.db.selectFrom('glossary_entries').where('glossary_entries.activity_id', '=', activity.id).where('glossary_entries.deleted_at', 'is', null)
  return staff ? entries : entries.where((eb) => eb.or([eb('is_approved', '=', true), eb('user_id', '=', me(ctx))]))
}

const withAuthor = (entries: ReturnType<typeof visible>) =>
  entries.innerJoin('users', 'users.id', 'glossary_entries.user_id').selectAll('glossary_entries').select('users.name as author')
type EntryRow = Awaited<ReturnType<ReturnType<typeof withAuthor>['executeTakeFirstOrThrow']>>

const formatOf = ({ glossary }: Place) => glossary.display_format as GlossaryFormat

/** What stands on the page about these entries. Asks a few questions for all of them together. */
async function show(ctx: Context, place: Place, rows: EntryRow[], withNames: boolean) {
  const ids = rows.map((row) => row.id)
  const [aliases, categories, stored, comments] = await Promise.all([
    ctx.db.selectFrom('glossary_aliases').select(['glossary_entry_id', 'name']).where('glossary_entry_id', '=', oneOf(ids)).orderBy('id').execute(),
    ctx.db
      .selectFrom('glossary_category_entry')
      .innerJoin('glossary_categories', 'glossary_categories.id', 'glossary_category_id')
      .select(['glossary_entry_id', 'name'])
      .where('glossary_entry_id', '=', oneOf(ids))
      .orderBy('name')
      .execute(),
    files.of(ctx, 'glossary_entry', ids, 'work'),
    place.glossary.allows_comments
      ? ctx.db
          .selectFrom('glossary_comments')
          .select((eb) => ['glossary_entry_id', eb.fn.countAll<number>().as('number')])
          .where('glossary_entry_id', '=', oneOf(ids))
          .where('deleted_at', 'is', null)
          .groupBy('glossary_entry_id')
          .execute()
      : [],
  ])
  const own = await Promise.all(rows.map(async (row) => place.staff || (row.user_id === me(ctx) && isYes(await rights.update(ctx, row)))))
  const byEntry = <One extends { glossary_entry_id: number }>(list: One[]) => Map.groupBy(list, (one) => one.glossary_entry_id)
  const [aliasesOf, categoriesOf, commentsOf] = [byEntry(aliases), byEntry(categories), byEntry(comments)]
  const filesOf = Map.groupBy(stored, (file) => file.attachable_id)

  return rows.map((row, index) => ({
    id: row.id,
    concept: row.concept,
    letter: letterOf(row.sort_key),
    definition: row.definition,
    isApproved: row.is_approved,
    /** Null in a layout that does not name authors. */
    author: withNames ? row.author : null,
    changed_at: row.updated_at,
    keywords: (aliasesOf.get(row.id) ?? []).map((one) => one.name),
    categories: (categoriesOf.get(row.id) ?? []).map((one) => one.name),
    files: (filesOf.get(row.id) ?? []).map(files.view),
    comments: commentsOf.get(row.id)?.[0]?.number ?? 0,
    canChange: own[index] === true,
  }))
}

type Way = 'alphabet' | 'category' | 'date' | 'author' | 'pending'

export type ListInput = {
  /** One of the ways. */
  browse: string
  /** One capital letter, "special", or "" for all. */
  letter: string
  /** The id of a category, "none", or "" for all. */
  category: string
  /** newest, oldest or updated. */
  sort: string
  search: string
  fullText: boolean
  page: number
}

export async function readList(ctx: Context, place: Place, input: ListInput) {
  const { activity, glossary, staff } = place
  const named = namesAuthors(formatOf(place))
  const waiting = staff
    ? (
        await visible(ctx, place)
          .select((eb) => eb.fn.countAll<number>().as('number'))
          .where('is_approved', '=', false)
          .executeTakeFirstOrThrow()
      ).number
    : null
  // A layout without authors must not name them in another place.
  const offered: Way[] = ['alphabet', 'category', 'date', ...(named ? ['author' as const] : []), ...(staff ? ['pending' as const] : [])]
  const browse = offered.find((way) => way === input.browse) ?? 'alphabet'

  const rows = chosen(visible(ctx, place), { ...input, browse })
  const { total } = await rows.select((eb) => eb.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
  const page = Math.min(input.page, Math.max(1, Math.ceil(total / glossary.per_page)))
  const entries = await withAuthor(rows)
    .$if(browse === 'date', (query) =>
      query.orderBy(input.sort === 'updated' ? 'glossary_entries.updated_at' : 'glossary_entries.created_at', input.sort === 'oldest' ? 'asc' : 'desc'),
    )
    .$if(browse === 'author', (query) => query.orderBy('users.name'))
    .orderBy('sort_key')
    .orderBy('glossary_entries.id')
    .limit(glossary.per_page)
    .offset((page - 1) * glossary.per_page)
    .execute()

  const { shows_alphabet, shows_all, shows_special, allows_comments, per_page } = glossary
  return {
    ...{ shows_alphabet, shows_all, shows_special, allows_comments },
    ...{ staff, browse, offered, waiting, total, page, perPage: per_page },
    format: formatOf(place),
    canAdd: isYes(await rights.create(ctx, activity)),
    canPrint: staff || glossary.allows_print,
    categories: browse === 'category' ? await readCategories(ctx, activity.id) : [],
    entries: await show(ctx, place, entries, named || browse === 'pending'),
  }
}

/** A search looks through all entries, whatever letter or category was chosen. */
function chosen(entries: ReturnType<typeof visible>, { browse, letter, category, search, fullText }: ListInput): ReturnType<typeof visible> {
  const words = search.trim()
  const rows = browse === 'pending' ? entries.where('is_approved', '=', false) : entries
  if (words !== '') {
    return rows.where((eb) =>
      eb.or([
        contains('glossary_entries.concept', words)(eb),
        eb.exists(eb.selectFrom('glossary_aliases').select('id').whereRef('glossary_entry_id', '=', 'glossary_entries.id').where(contains('glossary_aliases.name', words))),
        ...(fullText ? [contains('glossary_entries.definition', words)(eb)] : []),
      ]),
    )
  }
  if (browse === 'alphabet' && letter === 'special') return rows.where(sql<SqlBool>`sort_key !~ '^[a-z]'`)
  if (browse === 'alphabet' && /^[A-Z]$/.test(letter)) return rows.where('sort_key', 'like', `${letter.toLowerCase()}%`)
  if (browse !== 'category' || !/^(none|\d{1,15})$/.test(category)) return rows
  return rows.where(({ not, exists, selectFrom }) => {
    const places = selectFrom('glossary_category_entry').select('glossary_entry_id').whereRef('glossary_entry_id', '=', 'glossary_entries.id')
    return category === 'none' ? not(exists(places)) : exists(places.where('glossary_category_id', '=', Number(category)))
  })
}

/** An entry that this person may not read does not exist for them. */
const findEntry = async (ctx: Context, place: Place, entryId: number): Promise<EntryRow> =>
  found(await withAuthor(visible(ctx, place)).where('glossary_entries.id', '=', entryId).executeTakeFirst())

async function openEntry(ctx: Context, activityId: number, entryId: number, ask: (ctx: Context, entry: EntryRow) => Promise<Answer>, change = false) {
  const place = await openGlossary(ctx, activityId, change)
  const entry = await findEntry(ctx, place, entryId)
  allow(await ask(ctx, entry))
  return { place, entry }
}

const commentsOnPage = 30

export async function readEntry(ctx: Context, activityId: number, entryId: number, page: number) {
  const { place, entry: row } = await openEntry(ctx, activityId, entryId, rights.view)
  const { staff, glossary } = place
  const [entry] = await show(ctx, place, [row], staff || namesAuthors(formatOf(place)))
  return {
    entry: found(entry),
    staff,
    format: formatOf(place),
    comments: glossary.allows_comments ? await readComments(ctx, place, row, page) : null,
  }
}

async function readComments(ctx: Context, { staff }: Place, entry: EntryRow, asked: number) {
  const all = ctx.db.selectFrom('glossary_comments').where('glossary_entry_id', '=', entry.id).where('glossary_comments.deleted_at', 'is', null)
  const { total } = await all.select((eb) => eb.fn.countAll<number>().as('total')).executeTakeFirstOrThrow()
  const page = Math.min(asked, Math.max(1, Math.ceil(total / commentsOnPage)))
  const rows = await all
    .innerJoin('users', 'users.id', 'user_id')
    .select(['glossary_comments.id', 'user_id', 'body', 'glossary_comments.created_at', 'users.name', 'users.avatar_file_id'])
    .orderBy('glossary_comments.id')
    .limit(commentsOnPage)
    .offset((page - 1) * commentsOnPage)
    .execute()
  return {
    ...{ total, page, perPage: commentsOnPage },
    canAdd: isYes(await rights.comment(ctx, entry)),
    rows: rows.map(({ id, body, created_at, user_id, name, avatar_file_id }) => ({
      ...{ id, body, created_at },
      author: personOf({ name, avatar_file_id }),
      canDelete: staff || user_id === me(ctx),
    })),
  }
}

/** For adding an entry, or changing this one. */
export async function readForm(ctx: Context, activityId: number, entryId: number | null) {
  const place = await openGlossary(ctx, activityId)
  const around = {
    categories: await readCategories(ctx, activityId),
    startsLinked: place.glossary.auto_links,
    maxMb: await limitMb(ctx, await courseOf(ctx, place.activity)),
  }
  if (entryId === null) {
    allow(await rights.create(ctx, place.activity))
    return { ...around, entry: null }
  }
  const row = await findEntry(ctx, place, entryId)
  allow(await rights.update(ctx, row))
  const [shown] = await show(ctx, place, [row], false)
  const { concept, definition, keywords, files, categories: names } = found(shown)
  return {
    ...around,
    entry: {
      ...{ concept, definition, files },
      keywords: keywords.join('\n'),
      categories: around.categories.filter((one) => names.includes(one.name)).map((one) => one.id),
      is_linked: row.is_linked,
      is_case_sensitive: row.is_case_sensitive,
      is_whole_word: row.is_whole_word,
    },
  }
}

/** For the print view and the spreadsheet. */
export async function approvedEntries(ctx: Context, place: Place) {
  // shortcut: the whole glossary at once, add a letter filter when one grows past a few thousand entries.
  const rows = await withAuthor(visible(ctx, place)).where('is_approved', '=', true).orderBy('sort_key').orderBy('glossary_entries.id').execute()
  return { rows, entries: await show(ctx, place, rows, namesAuthors(formatOf(place))) }
}

/** Every approved entry on one plain page. */
export async function readPrint(ctx: Context, activityId: number) {
  const place = await openGlossary(ctx, activityId)
  if (!place.staff && !place.glossary.allows_print) refuse()
  return { course: (await courseOf(ctx, place.activity)).title, title: place.activity.title, entries: (await approvedEntries(ctx, place)).entries }
}

// ---- Changing

/** Letters that are signs of their own and still stand among the plain ones in a dictionary. */
const plainLetters: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' }

/** Where an entry stands in the alphabet: "Éclair" with the E. */
function sortKey(concept: string): string {
  const plain = concept.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  return [...(squish(plain.replace(/[ßæœøłđðþı]/g, (sign) => plainLetters[sign] as string)) || concept.toLowerCase())].slice(0, 200).join('')
}

/** Every concept and keyword of the glossary in small letters. The database cannot compare accented letters without case everywhere. */
export async function takenNames(ctx: Context, activityId: number, except: number | null = null): Promise<Set<string>> {
  const { rows } = await sql<{ name: string }>`
    select words.name from glossary_entries entries
    cross join lateral (select entries.concept as name union all select name from glossary_aliases where glossary_entry_id = entries.id) words
    where activity_id = ${activityId} and deleted_at is null and entries.id <> ${except ?? 0}`.execute(ctx.db)
  return new Set(rows.map((row) => row.name.toLowerCase()))
}

type Values = Omit<EntryValues, 'uploads'>

/** Writes one entry of this person with its keywords and categories. */
export async function write(ctx: PersonContext, { activity, glossary, staff }: Place, entry: Pick<EntryRow, 'id' | 'is_approved'> | null, values: Values) {
  const { concept, definition, is_linked, is_case_sensitive, is_whole_word } = values
  const now = new Date()
  const change = {
    ...{ concept, definition, is_linked, is_case_sensitive, is_whole_word },
    sort_key: sortKey(concept),
    // A student's change goes back for approval, and never brings back an entry that staff took down.
    is_approved: staff || (glossary.approves_by_default && (entry?.is_approved ?? true)),
    updated_at: now,
  }
  const { id } = entry
    ? await ctx.db.updateTable('glossary_entries').set(change).where('id', '=', entry.id).returning('id').executeTakeFirstOrThrow()
    : await ctx.db
        .insertInto('glossary_entries')
        .values({ ...change, activity_id: activity.id, user_id: ctx.user.id, created_at: now })
        .returning('id')
        .executeTakeFirstOrThrow()

  if (entry) {
    await ctx.db.deleteFrom('glossary_aliases').where('glossary_entry_id', '=', id).execute()
    await ctx.db.deleteFrom('glossary_category_entry').where('glossary_entry_id', '=', id).execute()
  }
  if (values.keywords.length > 0) {
    await ctx.db
      .insertInto('glossary_aliases')
      .values(values.keywords.map((name) => ({ glossary_entry_id: id, name })))
      .execute()
  }
  if (values.categories.length > 0) {
    await ctx.db
      .insertInto('glossary_category_entry')
      .values([...new Set(values.categories)].map((glossary_category_id) => ({ glossary_entry_id: id, glossary_category_id })))
      .execute()
  }
  return { id, isApproved: change.is_approved }
}

/** Adds an entry, or changes the given one. */
export function save(ctx: PersonContext, activityId: number, entryId: number | null, { uploads, ...values }: EntryValues): Promise<{ id: number; isApproved: boolean }> {
  return inTransaction(ctx, async (ctx) => {
    const place = await openGlossary(ctx, activityId, true)
    const { activity, glossary } = place
    const entry = entryId === null ? null : await findEntry(ctx, place, entryId)
    allow(await (entry ? rights.update(ctx, entry) : rights.create(ctx, activity)))

    const errors: Record<string, string> = {}
    if (!glossary.allows_duplicates && (await takenNames(ctx, activityId, entryId)).has(values.concept.toLowerCase())) errors.concept = 'This concept is already in the glossary.'
    const known = new Set((await readCategories(ctx, activityId)).map((one) => one.id))
    if (values.categories.some((id) => !known.has(id))) errors.categories = 'One of these categories is no longer there.'
    const kept = entry ? (await files.of(ctx, 'glossary_entry', entry.id, 'work')).length : 0
    if (kept + uploads.length > maxFiles) errors.uploads = `An entry can have ${maxFiles} files.`
    if (Object.keys(errors).length > 0) fieldErrors(errors)

    const saved = await write(ctx, place, entry, values)
    const course = await courseOf(ctx, activity)
    for (const upload of uploads) await files.store(ctx, { to: ['glossary_entry', saved.id], collection: 'work', upload, course })
    // A teacher who corrects the entry of a student does not do their work for them.
    if (!entry || entry.user_id === ctx.user.id) await completion.record(ctx, activity, ctx.user.id, 'submitted')
    return saved
  })
}

export const removeFile = (ctx: Context, activityId: number, entryId: number, fileId: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { entry } = await openEntry(ctx, activityId, entryId, rights.update, true)
    await files.remove(ctx, found((await files.of(ctx, 'glossary_entry', entry.id, 'work')).find((file) => file.id === fileId)))
  })

export async function approve(ctx: Context, activityId: number, entryId: number, on: boolean): Promise<void> {
  const { entry } = await openEntry(ctx, activityId, entryId, rights.approve)
  await ctx.db.updateTable('glossary_entries').set({ is_approved: on, updated_at: new Date() }).where('id', '=', entry.id).execute()
}

type Removed = Pick<EntryRow, 'id' | 'user_id' | 'concept'>

async function take(ctx: Context, activity: Activity, entries: Removed[]): Promise<void> {
  if (entries.length === 0) return
  await ctx.db
    .updateTable('glossary_entries')
    .set({ deleted_at: new Date() })
    .where('id', '=', oneOf(entries.map((entry) => entry.id)))
    .execute()
  for (const { id, concept } of entries) await audit(ctx, 'glossary.entry_deleted', { subject: ['glossary_entry', id], courseId: activity.course_id, data: { concept } })
  if (activity.completion_rule !== 'submitted') return
  const people = [...new Set(entries.map((entry) => entry.user_id))]
  const left = await ctx.db
    .selectFrom('glossary_entries')
    .select('user_id')
    .distinct()
    .where('activity_id', '=', activity.id)
    .where('user_id', '=', oneOf(people))
    .where('deleted_at', 'is', null)
    .execute()
  await completion.forget(
    ctx,
    activity,
    people.filter((id) => !left.some((row) => row.user_id === id)),
  )
}

export const remove = (ctx: Context, activityId: number, entryId: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { place, entry } = await openEntry(ctx, activityId, entryId, rights.update, true)
    await take(ctx, place.activity, [entry])
  })

/** For "Reset course". */
export const removeAll = async (ctx: Context, activity: Activity): Promise<void> =>
  take(
    ctx,
    activity,
    await ctx.db.selectFrom('glossary_entries').select(['id', 'user_id', 'concept']).where('activity_id', '=', activity.id).where('deleted_at', 'is', null).execute(),
  )

/** Gives the page of the comments that the new one is on. */
export async function addComment(ctx: Context, activityId: number, entryId: number, body: string): Promise<{ page: number }> {
  const { entry } = await openEntry(ctx, activityId, entryId, rights.comment)
  const now = new Date()
  await ctx.db
    .insertInto('glossary_comments')
    .values({ glossary_entry_id: entry.id, user_id: me(ctx), body, created_at: now, updated_at: now })
    .execute()
  const { number } = await ctx.db
    .selectFrom('glossary_comments')
    .select((eb) => eb.fn.countAll<number>().as('number'))
    .where('glossary_entry_id', '=', entry.id)
    .where('deleted_at', 'is', null)
    .executeTakeFirstOrThrow()
  return { page: Math.ceil(number / commentsOnPage) }
}

export async function removeComment(ctx: Context, activityId: number, entryId: number, commentId: number): Promise<void> {
  const { place, entry } = await openEntry(ctx, activityId, entryId, rights.view)
  const comment = found(
    await ctx.db
      .selectFrom('glossary_comments')
      .select(['id', 'user_id'])
      .where('id', '=', commentId)
      .where('glossary_entry_id', '=', entry.id)
      .where('deleted_at', 'is', null)
      .executeTakeFirst(),
  )
  if (!place.staff && comment.user_id !== me(ctx)) refuse()
  await ctx.db.updateTable('glossary_comments').set({ deleted_at: new Date() }).where('id', '=', comment.id).execute()
}
