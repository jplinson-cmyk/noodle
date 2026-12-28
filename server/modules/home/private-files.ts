import { TRPCError } from '@trpc/server'
import type { Selectable } from 'kysely'
import { endingOf, sizeLabel } from '../../../shared/files.ts'
import { type FileView, fileViews, privateQuotaMb } from '../../../shared/home.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import type { ZipEntry } from '../../core/download.ts'
import { FieldErrors, fieldErrors, found } from '../../core/errors.ts'
import { type FileRow, files, limitMb, opened } from '../../core/files.ts'
import { preferences } from '../../core/preferences.ts'
import { oneOf } from '../../core/standing.ts'
import type { DB } from '../../db/types.ts'
import { lockPerson } from './common.ts'

/** A person's own files and folders. Everything is found through that person, so an id of somebody else is a 404. */

type Folder = Selectable<DB['private_folders']>
type Kind = 'file' | 'folder'

const collection = 'private'
const filesOf = (ctx: Context, userId: number) => files.of(ctx, 'user', userId, collection)
const foldersOf = (ctx: Context, userId: number): Promise<Folder[]> =>
  ctx.db.selectFrom('private_folders').selectAll().where('user_id', '=', userId).orderBy('name').orderBy('id').execute()

/** The folder of each file. One that is not here lies at the top. */
async function placesOf(ctx: Context, userId: number): Promise<Map<number, number>> {
  const rows = await ctx.db
    .selectFrom('private_folder_files')
    .innerJoin('private_folders', 'private_folders.id', 'private_folder_files.folder_id')
    .select(['file_id', 'folder_id'])
    .where('private_folders.user_id', '=', userId)
    .execute()
  return new Map(rows.map((row) => [row.file_id, row.folder_id]))
}

const sizeOf = (all: FileRow[]) => all.reduce((sum, file) => sum + file.size, 0)

/** Everything at once: the quota keeps it small, and the tree shows it all anyway. */
export async function readPrivateFiles(ctx: PersonContext) {
  const { id } = ctx.user
  const [own, folders, places, display, maxMb] = await Promise.all([
    filesOf(ctx, id),
    foldersOf(ctx, id),
    placesOf(ctx, id),
    preferences.get<string>(ctx, id, 'files.display', 'icons'),
    limitMb(ctx),
  ])
  const used = sizeOf(own)
  return {
    display: fileViews.find((view) => view === display) ?? 'icons',
    folders: folders.map(({ id, parent_id, name, updated_at }) => ({ id, parentId: parent_id, name, changedAt: updated_at })),
    files: own
      .map((file) => ({ ...files.view(file), folderId: places.get(file.id) ?? null, changedAt: file.updated_at }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id),
    used: used ? sizeLabel(used) : '0',
    maxMb,
  }
}

export const chooseDisplay = (ctx: PersonContext, display: FileView): Promise<void> => preferences.set(ctx, ctx.user.id, 'files.display', display)

const folder = async (ctx: PersonContext, id: number): Promise<Folder> =>
  found(await ctx.db.selectFrom('private_folders').selectAll().where('id', '=', id).where('user_id', '=', ctx.user.id).executeTakeFirst())

const file = async (ctx: PersonContext, id: number): Promise<FileRow> =>
  found(
    await ctx.db
      .selectFrom('files')
      .selectAll()
      .where('id', '=', id)
      .where('attachable_type', '=', 'user')
      .where('attachable_id', '=', ctx.user.id)
      .where('collection', '=', collection)
      .executeTakeFirst(),
  )

/** One that is refused does not stop the others. */
export async function addFiles(ctx: PersonContext, folderId: number | null, uploads: string[]): Promise<{ added: number; refused: string[] }> {
  const refused: string[] = []
  await inTransaction(ctx, async (ctx) => {
    // Two uploads at once would each find room for themselves, and the folder could be deleted meanwhile.
    await lockPerson(ctx)
    if (folderId !== null) await folder(ctx, folderId)
    let used = sizeOf(await filesOf(ctx, ctx.user.id))
    for (const upload of uploads) {
      try {
        const { name, size } = await opened(ctx, upload)
        if (used + size > privateQuotaMb * 1024 ** 2) fieldErrors({ uploads: `${name} does not fit in your ${privateQuotaMb} MB.` })
        await put(ctx, (await files.store(ctx, { to: ['user', ctx.user.id], collection, upload })).id, folderId)
        used += size
      } catch (error) {
        if (!(error instanceof TRPCError && error.cause instanceof FieldErrors)) throw error
        refused.push(error.message)
      }
    }
  })
  return { added: uploads.length - refused.length, refused }
}

/** folderId null is the top. */
async function put(ctx: Context, fileId: number, folderId: number | null): Promise<void> {
  await ctx.db.deleteFrom('private_folder_files').where('file_id', '=', fileId).execute()
  if (folderId !== null) await ctx.db.insertInto('private_folder_files').values({ file_id: fileId, folder_id: folderId }).execute()
}

export async function createFolder(ctx: PersonContext, parentId: number | null, name: string): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    // The folder around it could be deleted meanwhile.
    await lockPerson(ctx)
    if (parentId !== null) await folder(ctx, parentId)
    await ctx.db.insertInto('private_folders').values({ user_id: ctx.user.id, parent_id: parentId, name }).execute()
  })
}

/** The ending of a file stays, so it still opens in the right program. */
export async function renameItem(ctx: PersonContext, kind: Kind, id: number, name: string): Promise<void> {
  if (kind === 'folder') {
    const { id: folderId } = await folder(ctx, id)
    await ctx.db.updateTable('private_folders').set({ name, updated_at: new Date() }).where('id', '=', folderId).execute()
    return
  }
  const old = await file(ctx, id)
  const ending = endingOf(old.name)
  const whole = ending === '' || name.toLowerCase().endsWith(`.${ending}`) ? name : name + old.name.slice(old.name.length - ending.length - 1)
  await ctx.db.updateTable('files').set({ name: whole, updated_at: new Date() }).where('id', '=', old.id).execute()
}

export async function moveItem(ctx: PersonContext, kind: Kind, id: number, into: number | null): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    // Two moves at once could put two folders inside each other.
    await lockPerson(ctx)
    if (into !== null) await folder(ctx, into)
    if (kind === 'file') return put(ctx, (await file(ctx, id)).id, into)

    const moved = await folder(ctx, id)
    if (into !== null && inside(await foldersOf(ctx, ctx.user.id), moved.id).includes(into)) fieldErrors({ into: 'A folder cannot go inside itself.' })
    await ctx.db.updateTable('private_folders').set({ parent_id: into, updated_at: new Date() }).where('id', '=', moved.id).execute()
  })
}

/** This folder and every folder in it. */
const inside = (all: Folder[], id: number): number[] => [id, ...all.filter((one) => one.parent_id === id).flatMap((one) => inside(all, one.id))]

/** A folder goes with everything in it. */
export async function deleteItem(ctx: PersonContext, kind: Kind, id: number): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await lockPerson(ctx)
    if (kind === 'file') {
      const gone = await file(ctx, id)
      await put(ctx, gone.id, null)
      return files.remove(ctx, gone)
    }
    const gone = inside(await foldersOf(ctx, ctx.user.id), (await folder(ctx, id)).id)
    const places = await placesOf(ctx, ctx.user.id)
    const lost = (await filesOf(ctx, ctx.user.id)).filter((one) => gone.includes(places.get(one.id) ?? 0))
    await dropFolders(ctx, gone)
    await files.remove(ctx, ...lost)
  })
}

async function dropFolders(ctx: Context, ids: number[]): Promise<void> {
  await ctx.db.deleteFrom('private_folder_files').where('folder_id', '=', oneOf(ids)).execute()
  // A folder that still holds another one cannot go.
  await ctx.db.updateTable('private_folders').set({ parent_id: null }).where('id', '=', oneOf(ids)).execute()
  await ctx.db.deleteFrom('private_folders').where('id', '=', oneOf(ids)).execute()
}

/** The files themselves go with everything else that hangs on the account. */
export const forgetFolders = async (ctx: Context, userId: number): Promise<void> =>
  dropFolders(
    ctx,
    (await foldersOf(ctx, userId)).map((one) => one.id),
  )

/** Every file with its folders in front: "files/Term 1/essay.docx". */
export async function privateFilesByPath(ctx: Context, userId: number): Promise<(ZipEntry & { path: string; size: number })[]> {
  const [own, folders, places] = await Promise.all([filesOf(ctx, userId), foldersOf(ctx, userId), placesOf(ctx, userId)])
  const byId = new Map(folders.map((one) => [one.id, one]))
  const pathOf = (id: number | null | undefined): string => {
    const one = byId.get(id ?? 0)
    return one ? `${pathOf(one.parent_id)}/${one.name}` : 'files'
  }
  return own.map((one) => ({ name: `${pathOf(places.get(one.id))}/${one.name}`, path: one.path, size: one.size }))
}
