import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { TRPCError } from '@trpc/server'
import { sql } from 'kysely'
import { config } from '../../config.ts'
import { audit } from '../../core/audit.ts'
import { afterCommit, afterRollback, type Context, inTransaction } from '../../core/context.ts'
import { conflict } from '../../core/errors.ts'
import { log } from '../../core/log.ts'
import { settings } from '../../core/settings.ts'
import type { Db } from '../../db/client.ts'
import { programVersion } from './load.ts'
import { belongsTo, isTaken, wrongTables } from './names.ts'
import { BadAddon, isOlder, isPublished, type Manifest, openPackage, type Package, readManifest, unpack } from './package.ts'
import { type Entry, folderOf, readState, saveState } from './state.ts'
import { checkTheme } from './theme.ts'
import { tryOut } from './try-out.ts'

/** Puts plugins and themes on the site, turns them on and off and takes them away. Callers ask for the right and the password first. */

/** Gives what was installed, with the version that was here before. */
export const install = (ctx: Context, zip: string): Promise<Manifest & { before: string | null }> =>
  alone(ctx, async (ctx) => {
    const addon = await openPackage(zip)
    const { manifest } = addon
    const { id, kind, version } = manifest
    const here = folderOf(id)
    const entry = readState()?.[id] ?? null
    const old = await manifestAt(here)
    const before = old?.version ?? entry?.version ?? null

    const oldKind = old?.kind ?? (entry ? 'plugin' : kind)
    if (oldKind !== kind) throw new BadAddon(`A ${oldKind} with the name "${id}" is already here. Remove it first.`)
    if (before !== null && isOlder(version, before)) {
      throw new BadAddon(`This file holds version ${version}, but the newer version ${before} is already here. Nothing was changed.`)
    }
    await demandUsable(addon)

    const work = workFolder()
    const away = workFolder()
    let placed = false
    const clear = () => Promise.all([rm(work, { recursive: true, force: true, maxRetries: 3 }), rm(away, { recursive: true, force: true, maxRetries: 3 })])
    afterRollback(ctx, async () => {
      if (placed) await move(here, work)
      if (existsSync(away)) await move(away, here)
      if (placed && kind === 'plugin') saveState(id, entry)
      await clear()
    })

    await unpack(addon, work)
    if (kind === 'plugin') await begin(ctx, manifest, work)
    if (existsSync(here)) await move(here, away)
    await move(work, here)
    placed = true
    if (kind === 'plugin') saveState(id, { on: true, version, failed: null })
    await audit(ctx, before === null ? 'addon.installed' : 'addon.updated', { data: { id, version } })
    await afterCommit(ctx, clear)
    return { ...manifest, before }
  })

/** Also starts what somebody put in the add-ons folder by hand, after the same checks. */
export const turnOn = (ctx: Context, id: string): Promise<void> =>
  alone(ctx, async (ctx) => {
    if (!existsSync(folderOf(id))) throw new BadAddon('Its files are gone from the add-ons folder. Install it again first.')
    const addon = await openPackage(folderOf(id))
    const { kind, version } = addon.manifest
    await demandUsable(addon)
    if (kind === 'theme') await settings.change(ctx, { theme: id })
    else {
      await begin(ctx, addon.manifest, folderOf(id))
      change(ctx, id, { on: true, version, failed: null })
    }
    await audit(ctx, 'addon.turned_on', { data: { id, version } })
  })

/** Settings and data stay. */
export const turnOff = (ctx: Context, id: string): Promise<void> =>
  alone(ctx, async (ctx) => {
    const entry = readState()?.[id]
    if (entry) change(ctx, id, { on: false, version: entry.version, failed: null })
    else if ((await settings.get(ctx, 'theme')) === id) await settings.change(ctx, { theme: null })
    else throw new BadAddon('This plugin or theme is not on.')
    await audit(ctx, 'addon.turned_off', { data: { id, ...(entry && { version: entry.version }) } })
  })

/** With its data: its activities go to "Deleted items", and its dashboard blocks and tables are deleted for good. */
export const remove = (ctx: Context, id: string, withData: boolean): Promise<void> =>
  alone(ctx, async (ctx) => {
    const here = folderOf(id)
    const entry = readState()?.[id]
    if (!existsSync(here) && !entry) throw new BadAddon('This plugin or theme is not here any more.')

    if (withData) await dropData(ctx, id)
    if ((await settings.get(ctx, 'theme')) === id) await settings.change(ctx, { theme: null })
    if (entry) change(ctx, id, null)
    await audit(ctx, withData ? 'addon.removed_with_data' : 'addon.removed', { data: { id, ...(entry && { version: entry.version }) } })
    if (!existsSync(here)) return
    const away = workFolder()
    await move(here, away)
    afterRollback(ctx, () => move(away, here))
    await afterCommit(ctx, () => rm(away, { recursive: true, force: true, maxRetries: 3 }))
  })

/** The rows of a table with a column "type" that are of this plugin. Not with "like", where a line below stands for any letter. */
const isOf = (id: string) => sql<boolean>`(type = ${id} or starts_with(type, ${`${id}_`}))`

/** How many activities in courses cannot be opened without this plugin. */
export async function activitiesOf(ctx: Context, id: string): Promise<number> {
  const { count } = await ctx.db
    .selectFrom('activities')
    .select((eb) => eb.fn.countAll<number>().as('count'))
    .where(isOf(id))
    .where('deleted_at', 'is', null)
    .executeTakeFirstOrThrow()
  return count
}

async function dropData(ctx: Context, id: string): Promise<void> {
  if (isTaken(id)) throw new BadAddon('Noodle itself uses this name, so there is no data to remove.')
  const gone = await ctx.db
    .updateTable('activities')
    .set({ deleted_at: new Date(), updated_at: new Date() })
    .where(isOf(id))
    .where('deleted_at', 'is', null)
    .returning(['id', 'course_id', 'title'])
    .execute()
  // shortcut: one line at a time in the log; write them together when a plugin with thousands of activities is removed.
  for (const activity of gone) await audit(ctx, 'activity.deleted', { subject: ['activity', activity.id], courseId: activity.course_id, data: { title: activity.title } })
  await ctx.db.deleteFrom('dashboard_blocks').where(isOf(id)).execute()
  const tables = (await tableNames(ctx.db)).filter((name) => belongsTo(id, name))
  // All in one, because they lead to each other. One that something else leads to stays, and then everything does.
  if (tables.length > 0) await sql`drop table ${sql.join(tables.map((name) => sql.table(name)))}`.execute(ctx.db)
  await sql`delete from noodle_migrations where starts_with(name, ${`${id}/`})`.execute(ctx.db)
}

async function demandUsable(addon: Package): Promise<void> {
  const { manifest } = addon
  if (isOlder(programVersion, manifest.needs)) {
    throw new BadAddon(`${manifest.name} needs Noodle ${manifest.needs} or newer, and this site has ${programVersion}. Update Noodle first.`)
  }
  if (manifest.kind === 'theme') checkTheme(manifest.theme)
  else if (!(await isPublished(addon))) throw new BadAddon('This is not a plugin published with Noodle. If it is newer than your Noodle, update Noodle first.')
}

/** Loads a plugin for the first time and makes its tables, in the transaction around it. What is wrong with it shows here, and not later on a page. */
async function begin(ctx: Context, { id, name }: Manifest, folder: string): Promise<void> {
  const refuse = (names: string) => new BadAddon(`${name} was not made the way Noodle expects, so nothing was changed. ${names}`)
  if (isTaken(id)) throw refuse(`Wrong or missing: ${id}`)
  const wanted = await tryOut(id, folder).catch((error) => {
    log.error('A plugin could not be loaded.', { error, id })
    throw refuse(error instanceof Error ? error.message : String(error))
  })
  const before = await tableNames(ctx.db)
  await migrateInside(ctx.db, id, path.join(folder, 'migrations'))
  const wrong = wrongTables(id, wanted, before, await tableNames(ctx.db))
  if (wrong.length > 0) throw refuse(`Wrong or missing: ${wrong.join(', ')}`)
}

/** What db/migrate.ts does, in one transaction with everything else, so that a plugin that cannot be installed leaves nothing behind. */
async function migrateInside(db: Db, id: string, folder: string): Promise<void> {
  if (!existsSync(folder)) return
  const { rows } = await sql<{ name: string }>`select name from noodle_migrations where starts_with(name, ${`${id}/`})`.execute(db)
  const done = new Set(rows.map((row) => row.name))
  for (const file of (await readdir(folder)).filter((name) => name.endsWith('.sql')).sort()) {
    const name = `${id}/${file}`
    if (done.has(name)) continue
    await sql.raw(await readFile(path.join(folder, file), 'utf8')).execute(db)
    await sql`insert into noodle_migrations (name) values (${name})`.execute(db)
  }
}

const tableNames = async (db: Db): Promise<string[]> =>
  (await sql<{ name: string }>`select tablename as name from pg_tables where schemaname = 'public'`.execute(db)).rows.map((row) => row.name)

const manifestAt = async (folder: string): Promise<Manifest | null> => {
  try {
    return readManifest(await readFile(path.join(folder, 'noodle.json'), 'utf8'))
  } catch {
    return null
  }
}

/** Saves it, and saves it back when the rest of the change fails. */
function change(ctx: Context, id: string, plugin: Entry | null): void {
  const before = readState()?.[id] ?? null
  saveState(id, plugin)
  afterRollback(ctx, () => saveState(id, before))
}

/** One change at a time, on the whole site, and all of it or nothing. */
async function alone<Result>(ctx: Context, work: (ctx: Context) => Promise<Result>): Promise<Result> {
  try {
    return await inTransaction(ctx, async (ctx) => {
      const { rows } = await sql<{ mine: boolean }>`select pg_try_advisory_xact_lock(7466002) as mine`.execute(ctx.db)
      if (!rows[0]?.mine) throw new BadAddon('Somebody else is changing the plugins and themes right now. Wait a few minutes, then try again.')
      await clearOld()
      return work(ctx)
    })
  } catch (error) {
    if (error instanceof BadAddon) conflict(error.message)
    if (error instanceof TRPCError) throw error
    log.error('A plugin or theme could not be changed.', { error })
    conflict('This did not work, so nothing was changed. The log of the server has the reason.')
  }
}

/** In the add-ons folder, because a folder can only be moved on its own disk. Nothing with such a name is ever loaded. */
const workFolder = () => path.join(config.addonsFolder, `.work-${randomBytes(10).toString('hex')}`)

/** What a run that was cut off left behind. */
async function clearOld(): Promise<void> {
  await mkdir(config.addonsFolder, { recursive: true })
  for (const name of await readdir(config.addonsFolder)) {
    const folder = path.join(config.addonsFolder, name)
    if (name.startsWith('.work-') && (await stat(folder)).mtimeMs < Date.now() - 24 * 3600_000) await rm(folder, { recursive: true, force: true, maxRetries: 3 })
  }
}

/** Windows refuses while another program, such as a virus scanner, is just reading a file in it. */
async function move(from: string, to: string): Promise<void> {
  for (let left = 20; ; left--) {
    try {
      return await rename(from, to)
    } catch (error) {
      if (left <= 1) {
        log.error('A folder could not be moved.', { error })
        throw new BadAddon('The files could not be moved, because another program is using them or the add-ons folder cannot be changed. Wait a minute, then try again.')
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
}
