import { newerText, titleKey } from '../../../shared/knowledge-text.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { conflict, fieldErrors, found, missing } from '../../core/errors.ts'
import { files, limitMb } from '../../core/files.ts'
import { me, minutesAgo } from '../../rights/facts.ts'
import { allow, file as fileRights, wikiPage as rights } from '../../rights/index.ts'
import { courseOf, personOf } from './common.ts'
import { type At, canWrite, openPage, openPlace, openToStaff, type Page, type Place, removedPages, unwrittenIn, writtenPages } from './wiki.ts'

// ---- Writing. While someone writes, others wait.

/** The lock ends this long after the browser of the writer was last heard from. */
const lockMinutes = 3

/** Takes or renews the lock. False when someone else is writing. */
async function lock(ctx: Context, page: Page, force = false): Promise<boolean> {
  const { numUpdatedRows } = await ctx.db
    .updateTable('wiki_pages')
    .set({ locked_by: me(ctx), locked_at: new Date() })
    .where('id', '=', page.id)
    .$if(!force, (query) => query.where((eb) => eb.or([eb('locked_by', 'is', null), eb('locked_by', '=', me(ctx)), eb('locked_at', '<=', minutesAgo(lockMinutes))])))
    .executeTakeFirstOrThrow()
  return numUpdatedRows > 0n
}

const unlock = (ctx: Context, page: Page) =>
  ctx.db.updateTable('wiki_pages').set({ locked_by: null, locked_at: null }).where('id', '=', page.id).where('locked_by', '=', me(ctx)).execute()

async function writerOf(ctx: Context, page: Page): Promise<string> {
  const row = await ctx.db.selectFrom('wiki_pages').innerJoin('users', 'users.id', 'locked_by').select('name').where('wiki_pages.id', '=', page.id).executeTakeFirst()
  return row?.name ?? 'Someone else'
}

const newestOf = (ctx: Context, page: Page) =>
  ctx.db.selectFrom('wiki_versions').select(['number', 'body']).where('wiki_page_id', '=', page.id).orderBy('number', 'desc').limit(1).executeTakeFirst()

/** Whoever may write a page may also write one that is not there yet. */
async function openToWrite(ctx: Context, at: At, change = false): Promise<Place> {
  const place = await openPlace(ctx, at, change)
  allow(await (place.page ? rights.update(ctx, place.page) : rights.create(ctx, place.activity, place.space)))
  return place
}

/** The text to start from and the number of its version, 0 for a new page; or who is writing now. force: takes the page from them, which only staff do. */
export async function startWriting(ctx: Context, at: At, force: boolean): Promise<{ writer: string } | { writer: null; body: string; number: number }> {
  const { page } = await openToWrite(ctx, at)
  if (!page) return { writer: null, body: '', number: 0 }
  if (force) allow(await rights.moderate(ctx, page))
  if (!(await lock(ctx, page, force))) return { writer: await writerOf(ctx, page) }
  return { writer: null, ...found(await newestOf(ctx, page)) }
}

/** The browser asks for this every minute while the text box is open. writer: somebody else took the page over. */
export async function keepWriting(ctx: Context, at: At): Promise<{ writer: string | null }> {
  const { page } = await openToWrite(ctx, at)
  return { writer: page && !(await lock(ctx, page)) ? await writerOf(ctx, page) : null }
}

export async function stopWriting(ctx: Context, at: At): Promise<void> {
  const { page } = await openPlace(ctx, at)
  if (page) await unlock(ctx, page)
}

const ownerIn = (space: string, letter: 'g' | 'u') => (space.startsWith(letter) ? Number(space.slice(1)) : null)

/** Undefined when somebody else made the same page at this moment. */
function addPage(ctx: Context, { activity, space, title }: Place): Promise<Page | undefined> {
  const now = new Date()
  return ctx.db
    .insertInto('wiki_pages')
    .values({
      ...{ activity_id: activity.id, space, title, title_key: titleKey(title), created_at: now, updated_at: now },
      ...{ group_id: ownerIn(space, 'g'), user_id: ownerIn(space, 'u') },
    })
    .onConflict((clash) => clash.columns(['activity_id', 'space', 'title_key']).doNothing())
    .returningAll()
    .executeTakeFirst()
}

/** False for a text that was the same already, which makes no version. */
async function addVersion(ctx: PersonContext, { activity }: Place, page: Page, body: string, before: { number: number; body: string } | undefined): Promise<boolean> {
  if (before?.body === body) return false
  const now = new Date()
  const number = (before?.number ?? 0) + 1
  await ctx.db.insertInto('wiki_versions').values({ wiki_page_id: page.id, number, user_id: ctx.user.id, body, created_at: now, updated_at: now }).execute()
  await audit(ctx, before ? 'wiki.page_updated' : 'wiki.page_created', {
    subject: ['wiki_page', page.id],
    courseId: activity.course_id,
    data: { title: page.title, version: number },
  })
  return true
}

/** Saves a new version, and the page itself when it is the first. base: the number of the version the writer started from, 0 for a new page. */
export const savePage = (ctx: PersonContext, at: At, body: string, base: number): Promise<'created' | 'saved' | 'same'> =>
  inTransaction(ctx, async (ctx) => {
    const place = await openToWrite(ctx, at, true)
    const before = place.page ? await newestOf(ctx, place.page) : undefined
    if ((before?.number ?? 0) !== base) fieldErrors({ body: newerText })
    const page = place.page ?? (await addPage(ctx, place)) ?? fieldErrors({ body: newerText })
    if (!(await lock(ctx, page))) fieldErrors({ body: 'Someone else is writing in this page now. Your text is still here: try again in a few minutes.' })
    await unlock(ctx, page)
    if (!(await addVersion(ctx, place, page, body, before))) return 'same'
    return before ? 'saved' : 'created'
  })

// ---- Versions

const versionsOnPage = 20
const versionsOf = (ctx: Context, page: Page) =>
  ctx.db
    .selectFrom('wiki_versions')
    .innerJoin('users', 'users.id', 'wiki_versions.user_id')
    .select(['number', 'users.name as writer', 'wiki_versions.created_at as written_at'])
    .where('wiki_page_id', '=', page.id)

export async function readHistory(ctx: Context, at: At, asked: number) {
  const place = await openPage(ctx, at)
  const { total, current } = await ctx.db
    .selectFrom('wiki_versions')
    .select((eb) => [eb.fn.countAll<number>().as('total'), eb.fn.max('number').as('current')])
    .where('wiki_page_id', '=', place.page.id)
    .executeTakeFirstOrThrow()
  const page = Math.min(asked, Math.max(1, Math.ceil(total / versionsOnPage)))
  return {
    ...{ total, current, page, perPage: versionsOnPage },
    versions: await versionsOf(ctx, place.page)
      .orderBy('number', 'desc')
      .limit(versionsOnPage)
      .offset((page - 1) * versionsOnPage)
      .execute(),
  }
}

/** The column holds no larger number, and PostgreSQL stops with an error at one. */
const mostVersions = 2 ** 31 - 1

/** One old text, or two to compare, the older one first. */
export async function readVersions(ctx: Context, at: At, numbers: number[]) {
  const place = await openPage(ctx, at)
  if (numbers.some((number) => number > mostVersions)) missing()
  const texts = await versionsOf(ctx, place.page).select('body').where('number', 'in', numbers).orderBy('number').execute()
  if (texts.length !== numbers.length) missing()
  return Promise.all(texts.map(async (text) => ({ ...text, unwritten: numbers.length === 1 ? await unwrittenIn(ctx, place, text.body) : [] })))
}

async function findVersion(ctx: Context, page: Page, number: number) {
  if (number > mostVersions) missing()
  return found(await ctx.db.selectFrom('wiki_versions').select(['id', 'body']).where('wiki_page_id', '=', page.id).where('number', '=', number).executeTakeFirst())
}

/** An old text becomes the newest version. False when it was the same already. */
export const restoreVersion = (ctx: PersonContext, at: At, number: number): Promise<boolean> =>
  inTransaction(ctx, async (ctx) => {
    const place = await openPage(ctx, at, rights.update, true)
    const { body } = await findVersion(ctx, place.page, number)
    if (!(await lock(ctx, place.page))) conflict(`${await writerOf(ctx, place.page)} is writing in this page now, so nothing changed. Try again in a few minutes.`)
    await unlock(ctx, place.page)
    return addVersion(ctx, place, place.page, body, await newestOf(ctx, place.page))
  })

/** One version goes for good. The page keeps at least one. */
export const removeVersion = (ctx: Context, at: At, number: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { activity, page } = await openPage(ctx, at, rights.moderate, true)
    const version = await findVersion(ctx, page, number)
    const other = await ctx.db.selectFrom('wiki_versions').select('id').where('wiki_page_id', '=', page.id).where('id', '!=', version.id).limit(1).executeTakeFirst()
    if (!other) conflict('This is the only version. Remove the page instead.')
    await ctx.db.deleteFrom('wiki_versions').where('id', '=', version.id).execute()
    await audit(ctx, 'wiki.version_deleted', { subject: ['wiki_page', page.id], courseId: activity.course_id, data: { title: page.title, version: number } })
  })

// ---- Comments

const commentsOnPage = 20
const commentsOf = (ctx: Context, page: Page) => ctx.db.selectFrom('wiki_comments').where('wiki_page_id', '=', page.id).where('wiki_comments.deleted_at', 'is', null)
const countComments = async (ctx: Context, page: Page): Promise<number> =>
  (
    await commentsOf(ctx, page)
      .select((eb) => eb.fn.countAll<number>().as('total'))
      .executeTakeFirstOrThrow()
  ).total

export async function readComments(ctx: Context, at: At, asked: number) {
  const place = await openPage(ctx, at)
  const total = await countComments(ctx, place.page)
  const page = Math.min(asked, Math.max(1, Math.ceil(total / commentsOnPage)))
  const rows = await commentsOf(ctx, place.page)
    .innerJoin('users', 'users.id', 'user_id')
    .select(['wiki_comments.id', 'user_id', 'body', 'wiki_comments.created_at', 'users.name', 'users.avatar_file_id'])
    .orderBy('wiki_comments.id')
    .limit(commentsOnPage)
    .offset((page - 1) * commentsOnPage)
    .execute()
  const writes = await canWrite(ctx, place)
  return {
    ...{ total, page, perPage: commentsOnPage },
    // The rule of rights.deleteComment, whose parts were asked for once above.
    comments: rows.map((row) => ({ id: row.id, body: row.body, created_at: row.created_at, author: personOf(row), canRemove: place.staff || (writes && row.user_id === me(ctx)) })),
  }
}

/** Gives the page of the comments that the new one is on. */
export async function addComment(ctx: Context, at: At, body: string): Promise<{ page: number }> {
  const { page } = await openPage(ctx, at, rights.update)
  const now = new Date()
  await ctx.db
    .insertInto('wiki_comments')
    .values({ wiki_page_id: page.id, user_id: me(ctx), body, created_at: now, updated_at: now })
    .execute()
  return { page: Math.ceil((await countComments(ctx, page)) / commentsOnPage) }
}

export async function removeComment(ctx: Context, at: At, commentId: number): Promise<void> {
  const { page } = await openPage(ctx, at)
  const comment = found(await commentsOf(ctx, page).select(['id', 'user_id']).where('id', '=', commentId).executeTakeFirst())
  allow(await rights.deleteComment(ctx, page, comment))
  await ctx.db.updateTable('wiki_comments').set({ deleted_at: new Date() }).where('id', '=', comment.id).execute()
}

// ---- Files

export async function readFiles(ctx: Context, at: At) {
  const place = await openPage(ctx, at)
  const stored = await ctx.db
    .selectFrom('files')
    .innerJoin('users', 'users.id', 'files.uploaded_by')
    .select(['files.id', 'files.name', 'mime', 'size', 'uploaded_by', 'files.created_at', 'users.name as by'])
    .where('attachable_type', '=', 'wiki_page')
    .where('attachable_id', '=', place.page.id)
    .where('collection', '=', 'content')
    .orderBy('files.name')
    .orderBy('files.id')
    .execute()
  const writes = await canWrite(ctx, place)
  return {
    maxMb: await limitMb(ctx, await courseOf(ctx, place.activity)),
    // The rule of rights/file.ts, whose parts were asked for once above.
    files: stored.map((file) => ({ ...files.view(file), by: file.by, at: file.created_at, canRemove: place.staff || (writes && file.uploaded_by === me(ctx)) })),
  }
}

export const addFiles = (ctx: PersonContext, at: At, uploads: string[]): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { activity, page } = await openPage(ctx, at, rights.update)
    const course = await courseOf(ctx, activity)
    for (const upload of uploads) await files.store(ctx, { to: ['wiki_page', page.id], collection: 'content', upload, course })
  })

export const removeFile = (ctx: Context, at: At, fileId: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { page } = await openPage(ctx, at)
    const file = found((await files.of(ctx, 'wiki_page', page.id, 'content')).find((one) => one.id === fileId))
    allow(await fileRights.delete(ctx, file))
    await files.remove(ctx, file)
  })

// ---- Administration

export async function readAdministration(ctx: Context, activityId: number, space: string) {
  const place = await openToStaff(ctx, activityId, space)
  return {
    pages: await writtenPages(ctx, place).select(['wiki_pages.id', 'title', 'number', 'writer', 'written_at']).orderBy('title').execute(),
    removed: await removedPages(ctx, place).select(['id', 'title', 'deleted_at']).orderBy('deleted_at', 'desc').orderBy('id', 'desc').execute(),
  }
}

/** The title becomes free for a new page. The line break cannot occur in a real title. */
export const removePage = (ctx: Context, activityId: number, space: string, pageId: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const place = await openToStaff(ctx, activityId, space)
    const { title } = found(await writtenPages(ctx, place).select('title').where('wiki_pages.id', '=', pageId).executeTakeFirst())
    const now = new Date()
    await ctx.db
      .updateTable('wiki_pages')
      .set({ title_key: `${titleKey(title)}\n${pageId}`, locked_by: null, locked_at: null, deleted_at: now, updated_at: now })
      .where('id', '=', pageId)
      .execute()
    await audit(ctx, 'wiki.page_removed', { subject: ['wiki_page', pageId], courseId: place.activity.course_id, data: { title } })
  })

export async function restorePage(ctx: Context, activityId: number, space: string, pageId: number): Promise<void> {
  const place = await openToStaff(ctx, activityId, space)
  const { title } = found(await removedPages(ctx, place).select('title').where('id', '=', pageId).executeTakeFirst())
  try {
    await inTransaction(ctx, async (ctx) => {
      await ctx.db
        .updateTable('wiki_pages')
        .set({ title_key: titleKey(title), deleted_at: null, updated_at: new Date() })
        .where('id', '=', pageId)
        .execute()
      await audit(ctx, 'wiki.page_restored', { subject: ['wiki_page', pageId], courseId: place.activity.course_id, data: { title } })
    })
  } catch (error) {
    // A new page took the title meanwhile, which the database does not allow twice.
    if ((error as { code?: string }).code !== '23505') throw error
    conflict(`A page called "${title}" exists already. Remove that one first.`)
  }
}
