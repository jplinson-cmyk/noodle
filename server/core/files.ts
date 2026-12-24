import { randomBytes } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import { copyFile, mkdir, open, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type {} from '@fastify/static'
import type { FastifyReply } from 'fastify'
import type { Selectable } from 'kysely'
import { allowed, endingOf, iconOf, kindOf, sizeLabel, typeLabel } from '../../shared/files.ts'
import { config } from '../config.ts'
import type { DB } from '../db/client.ts'
import type { Kind } from './audit.ts'
import { afterCommit, afterRollback, type Context, type PersonContext } from './context.ts'
import { fieldErrors, missing } from './errors.ts'
import { typeOf } from './file-type.ts'
import { decrypt, encrypt } from './secret.ts'
import { settings } from './settings.ts'
import { clean } from './text.ts'

export type FileRow = Selectable<DB['files']>
type Owner = [type: Kind, id: number]
type Uploaded = { path: string; name: string; mime: string; size: number; userId: number; until: number }

const day = 24 * 3600 * 1000
/** Uploads that no form has taken yet. */
const waiting = 'uploads'
const newPath = (folder: string) => `${folder}/${randomBytes(20).toString('hex')}`

/** Where a file of the storage is on the disk. A path that leads out of the storage is refused. */
export function onDisk(path: string): string {
  const full = resolve(config.storage, path)
  if (!full.startsWith(resolve(config.storage) + sep)) throw new Error('This path leads out of the storage.')
  return full
}

const sizeOnDisk = async (path: string): Promise<number | null> => (await stat(onDisk(path)).catch(() => null))?.size ?? null
const erase = (path: string) => rm(onDisk(path), { force: true })

/** For showing only. Slashes and signs that cannot be seen would break the header of a download. */
export function cleanName(name: string): string {
  const letters = [
    ...clean(name)
      .replace(/[\x00-\x1f\x7f/\\\u202a-\u202e\u2066-\u2069]+/g, '')
      .trim(),
  ]
  const ending = endingOf(name)
  return letters.length > 255 ? `${letters.slice(0, 254 - ending.length).join('')}.${ending}` : letters.join('') || 'file'
}

type Course = { max_upload_mb: number | null } | null

/** In MB. A course can lower the limit of the site, never raise it. */
export async function limitMb(ctx: Context, course?: Course): Promise<number> {
  const site = await settings.get(ctx, 'max_upload_mb')
  return Math.min(site, course?.max_upload_mb || site)
}

/** First half of an upload: keeps the bytes and gives a note for the form that will store them. Only this person can use it, for a day. */
export async function receive(ctx: PersonContext, name: string, content: Readable & { truncated?: boolean }) {
  const path = newPath(waiting)
  await mkdir(onDisk(waiting), { recursive: true })
  try {
    await pipeline(content, createWriteStream(onDisk(path), { flags: 'wx' }))
    if (content.truncated) fieldErrors({ file: `${name} is too large.` })
    const size = (await sizeOnDisk(path)) ?? 0
    const file: Uploaded = { path, name: cleanName(name), mime: (await readType(path, name)) ?? '', size, userId: ctx.user.id, until: Date.now() + day }
    return { upload: encrypt(JSON.stringify(file)), name: file.name, mime: file.mime, size }
  } catch (error) {
    await erase(path)
    throw error
  }
}

async function readType(path: string, name: string): Promise<string | null> {
  const file = await open(onDisk(path))
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(4096), 0, 4096, 0)
    return typeOf(buffer.subarray(0, bytesRead), name)
  } finally {
    await file.close()
  }
}

/** What to check besides the rules for every upload. field: where the form shows the message. */
type Rules = { course?: Course; only?: readonly string[]; maxKb?: number | null; field?: string }

/** An upload that was checked and still waits: for reading a CSV, or to look at a picture. */
export async function opened(ctx: PersonContext, upload: string, { course, only, maxKb, field = 'uploads' }: Rules = {}): Promise<Uploaded> {
  const fail = (message: string) => fieldErrors({ [field]: message })
  const file = readNote(upload)
  if (!file || file.userId !== ctx.user.id || file.until < Date.now() || (await sizeOnDisk(file.path)) !== file.size) return fail('The file is no longer here. Choose it again.')

  const ending = endingOf(file.name)
  const limit = await limitMb(ctx, course)
  if (file.size > limit * 1024 ** 2) fail(`${file.name} is too large. The limit is ${limit} MB.`)
  if (maxKb && file.size > maxKb * 1024) fail(`${file.name} is too large. The limit is ${sizeLabel(maxKb * 1024)}.`)
  if (only && !fits(file, only)) fail(`${file.name} is not the right type of file. Use ${inWords(only)}.`)
  if (!file.mime || !(only ?? allowed).includes(ending)) fail(`${file.name} is not an allowed type of file. Use a document, image, audio, video, text or ZIP file.`)
  return file
}

function readNote(upload: string): Uploaded | null {
  try {
    return JSON.parse(decrypt(upload))
  } catch {
    return null
  }
}

/** A picture has to be one inside too: it is shown in pages. */
function fits({ name, mime }: Uploaded, only: readonly string[]): boolean {
  const pictures: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon' }
  const ending = endingOf(name)
  return only.includes(ending) && (!(ending in pictures) || only.some((one) => pictures[one] === mime))
}

const inWords = (endings: readonly string[]) => new Intl.ListFormat('en-GB', { type: 'disjunction' }).format(endings.map((ending) => ending.toUpperCase()))

export type Stored = { to: Owner; collection: string; folder?: string | null }

async function insert(ctx: Context, row: Omit<FileRow, 'id' | 'disk' | 'created_at' | 'updated_at'>): Promise<FileRow> {
  return ctx.db
    .insertInto('files')
    .values({ ...row, disk: 'local' })
    .returningAll()
    .executeTakeFirstOrThrow()
}

/** Brings content to its place. It goes again when the transaction is taken back. */
async function place(ctx: Context, write: (to: string) => Promise<unknown>, size: number): Promise<string> {
  const path = newPath('files')
  await mkdir(onDisk('files'), { recursive: true })
  afterRollback(ctx, () => erase(path))
  await write(onDisk(path))
  // A full disk can cut a file short without an error, and the person would read "saved".
  if ((await sizeOnDisk(path)) !== size) {
    await erase(path)
    throw new Error('A file could not be stored. Is the disk full?')
  }
  return path
}

export const files = {
  /** Second half of an upload: checks it and keeps it. Callers ask for the right first. */
  async store(ctx: PersonContext, { to, collection, folder = null, upload, ...rules }: Stored & Rules & { upload: string }): Promise<FileRow> {
    const { path: from, name, mime, size } = await opened(ctx, upload, rules)
    // Copied, not moved: when something else in the form is wrong, the same upload is sent again.
    const path = await place(ctx, (to) => copyFile(onDisk(from), to, constants.COPYFILE_FICLONE), size)
    await afterCommit(ctx, () => erase(from))
    return insert(ctx, { attachable_type: to[0], attachable_id: to[1], collection, folder, path, name, mime, size, uploaded_by: ctx.user.id })
  },

  /** Something the program has in its hands, such as a picture it made smaller or a file from a backup. Its type is found by content, too. */
  async write(ctx: Context, { to, collection, folder = null, name, content, by }: Stored & { name: string; content: Buffer; by: number }): Promise<FileRow> {
    const mime = typeOf(content.subarray(0, 4096), name) ?? 'application/octet-stream'
    const path = await place(ctx, (to) => writeFile(to, content), content.length)
    return insert(ctx, { attachable_type: to[0], attachable_id: to[1], collection, folder, path, name: cleanName(name), mime, size: content.length, uploaded_by: by })
  },

  /** A second file with its own content, for a copied activity. */
  async copy(ctx: Context, file: FileRow, to: Owner): Promise<FileRow> {
    const { id, created_at, updated_at, disk, ...row } = file
    const path = await place(ctx, (to) => copyFile(onDisk(file.path), to), file.size)
    return insert(ctx, { ...row, attachable_type: to[0], attachable_id: to[1], path })
  },

  /** The content goes once the change is saved. */
  async remove(ctx: Context, ...gone: Pick<FileRow, 'id' | 'path'>[]): Promise<void> {
    if (gone.length === 0) return
    await ctx.db
      .deleteFrom('files')
      .where(
        'id',
        'in',
        gone.map((file) => file.id),
      )
      .execute()
    await afterCommit(ctx, () => Promise.all(gone.map((file) => erase(file.path))))
  },

  /** The files of one or more things, oldest first. */
  of(ctx: Context, type: Kind, ids: number | number[], collection?: string): Promise<FileRow[]> {
    const list = Array.isArray(ids) ? ids : [ids]
    if (list.length === 0) return Promise.resolve([])
    let query = ctx.db.selectFrom('files').selectAll().where('attachable_type', '=', type).where('attachable_id', 'in', list)
    if (collection) query = query.where('collection', '=', collection)
    return query.orderBy('id').execute()
  },

  /** Without the name of the site, so text that holds it survives a move to another address. /download behind it always saves, /play is for players. */
  url: ({ id }: { id: number }): string => `/files/${id}`,

  /** What the browser may know about it. */
  view: (file: Pick<FileRow, 'id' | 'name' | 'mime' | 'size'>) => ({
    id: file.id,
    name: file.name,
    url: files.url(file),
    kind: kindOf(file.mime),
    icon: iconOf(file),
    type: typeLabel(file.name),
    size: sizeLabel(file.size),
  }),
}

/** For planned work: uploads that never became part of anything. */
export async function clearUploads(): Promise<void> {
  for (const name of await readdir(onDisk(waiting)).catch(() => [])) {
    const { mtimeMs } = await stat(onDisk(join(waiting, name)))
    if (mtimeMs < Date.now() - day) await erase(join(waiting, name))
  }
}

/** The header that names a download. In UTF-8, because a header itself takes no other signs. */
export function disposition(name: string, how: 'inline' | 'attachment' = 'attachment'): string {
  return `${how}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`)}`
}

type Sending = { inline?: boolean; cache?: string }

/** Sends a file of the storage. Callers ask for the right first. inline: the browser may show it instead of saving it. */
export async function sendFile(
  reply: FastifyReply,
  { path, name, mime }: Pick<FileRow, 'path' | 'name' | 'mime'>,
  { inline = false, cache = 'private, no-cache' }: Sending = {},
): Promise<FastifyReply> {
  if ((await sizeOnDisk(path)) === null) missing()
  reply
    .type(mime.startsWith('text/') ? `${mime}; charset=utf-8` : mime)
    .header('Content-Disposition', disposition(name, inline ? 'inline' : 'attachment'))
    .header('Cache-Control', cache)
  // Whatever somebody put into it, it is no page of this site. The PDF viewer of Chrome does not start in a sandbox.
  if (mime !== 'application/pdf')
    reply.header('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'")
  return reply.sendFile(path, config.storage, { contentType: false, cacheControl: false })
}

export const readStored = (file: Pick<FileRow, 'path'>) => createReadStream(onDisk(file.path))
