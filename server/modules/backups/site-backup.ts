import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readdir, realpath, rename, rm, stat, statfs } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { ZipEntry, ZipFile } from 'node:zlib'
import { config, root } from '../../config.ts'
import type { Context } from '../../core/context.ts'
import { defineJob } from '../../core/jobs.ts'
import { writeZip } from './archive.ts'
import { postgres } from './postgres.ts'

/**
 * The whole site in one zip: database, uploads, settings and program. Unpacked in an empty folder, start-noodle builds the
 * database again from it: see start.ts.
 */

const hour = 3600 * 1000
/** Kept at least this many days, and never fewer files than this. */
const keep = 14
const neededSpace = 2 * 1024 ** 3

/** Too big, only useful on this PC, or made again by itself. */
const leftOut = /^(\.git|\.env\.new|node_modules|database\.dump|public\/storage|storage\/(postgres[^/]*|backups|framework|logs\/.+\.log|app\/private\/(uploads|livewire-tmp)))$/

const same = (one: string, other: string) => path.relative(one, other) === ''

/** Newest first, by the date in the name: the one of the file changes when somebody copies it. One from the future, made while the clock was wrong, does not count. */
async function made(folder: string): Promise<{ file: string; at: number }[]> {
  const names = await readdir(folder).catch(() => [])
  return names
    .flatMap((name) => {
      const [, day, hours, minutes, seconds] = /^noodle-(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)(\d\d)\.zip$/.exec(name) ?? []
      const at = Date.parse(`${day}T${hours}:${minutes}:${seconds}Z`)
      return at <= Date.now() + hour ? [{ file: path.join(folder, name), at }] : []
    })
    .sort((one, other) => other.at - one.at)
}

/** Once a day. A little early, so that it does not move to a later hour every day. After a failure it waits an hour, because every try reads the whole site. */
export async function isDue(ctx: Context): Promise<boolean> {
  if (!config.backupFolder) return false
  const failed = await ctx.db
    .selectFrom('scheduled_runs')
    .select('id')
    .where('task', '=', siteBackupJob.name)
    .where('started_at', '>', new Date(Date.now() - hour))
    // Empty: it was cut off, or it runs.
    .where((is) => is.or([is('ok', '=', false), is('ok', 'is', null)]))
    .executeTakeFirst()
  const [latest] = failed ? [] : await made(path.resolve(root, config.backupFolder))
  return !failed && (latest?.at ?? 0) < Date.now() - 20 * hour
}

/** Gives the new file. program: the folder that goes into it. */
export async function makeSiteBackup(program = root): Promise<string> {
  if (!config.backupFolder) throw new Error('No backup folder is set. Set BACKUP_FOLDER in the server file to a folder on another disk.')
  const folder = path.resolve(root, config.backupFolder)
  await mkdir(folder, { recursive: true })
  for (const old of (await made(folder)).slice(keep)) if (old.at < Date.now() - keep * 24 * hour) await rm(old.file, { force: true })
  // What a run that was cut off left behind.
  for (const name of await readdir(folder)) {
    const file = path.join(folder, name)
    if (name.startsWith('unfinished-') && (await stat(file)).mtimeMs < Date.now() - 6 * hour) await rm(file, { force: true })
  }
  const { bavail, bsize } = await statfs(folder)
  if (bavail * bsize < neededSpace) throw new Error('Less than 2 GB is free on the disk with the backups, so no backup was made.')

  const part = path.join(folder, `unfinished-${randomBytes(6).toString('hex')}`)
  const [date, time] = new Date().toISOString().slice(0, 19).split('T') as [string, string]
  const to = path.join(folder, `noodle-${date}-${time.replaceAll(':', '')}.zip`)
  try {
    // The database first: a file uploaded during the backup is then only extra, never missing.
    await dump(`${part}.dump`)
    await zip(program, folder, `${part}.dump`, `${part}.zip`)
    await rename(`${part}.zip`, to)
  } finally {
    await rm(`${part}.dump`, { force: true })
    await rm(`${part}.zip`, { force: true })
  }
  await copyFile(path.join(import.meta.dirname, 'how-to-restore.txt'), path.join(folder, 'how-to-restore.txt'))
  return to
}

async function dump(to: string): Promise<void> {
  const { host, port, user, password, database } = config.database
  // Whoever has these is logged in as somebody else, and a restored site must not open visits again that were ended.
  const without = ['sessions', 'password_reset_tokens'].map((table) => `--exclude-table-data=${table}`)
  await promisify(execFile)(postgres('pg_dump'), ['-w', '-Fc', ...without, '-h', host, '-p', String(port), '-U', user, '-f', to, database], {
    env: { ...process.env, PGPASSWORD: password ?? '' },
    timeout: 20 * 60_000,
    windowsHide: true,
  }).catch((cause) => {
    throw new Error(cause.code === 'ENOENT' ? 'The program pg_dump of PostgreSQL 16 was not found.' : cause.stderr?.trim() || 'pg_dump took too long.', { cause })
  })
}

async function zip(program: string, folder: string, dump: string, to: string): Promise<void> {
  let count = 0
  const all = async function* () {
    for await (const [name, file] of filesOf(program, folder, dump)) {
      const entry = await entryOf(name, file)
      // Deleted since the folder was read.
      if (!entry) continue
      count++
      yield entry
    }
  }
  await writeZip(to, all())

  // Read it back before it counts as a backup.
  const written = await ZipFile.open(to)
  try {
    if (written.size !== count || (await written.get('database.dump')).size !== (await stat(dump)).size) throw new Error('The backup file is not complete.')
  } finally {
    await written.close()
  }
}

async function* filesOf(program: string, backups: string, dump: string): AsyncGenerator<[name: string, file: string]> {
  const { storage, addonsFolder } = config
  const seen = new Set<string>()
  async function* inside(folder: string, name: string, without: string[]): AsyncGenerator<[string, string]> {
    // A link can lead to a folder around it.
    const real = await realpath(folder)
    if (seen.has(real)) return
    seen.add(real)
    for (const one of await readdir(folder, { withFileTypes: true })) {
      const [file, inZip] = [path.join(folder, one.name), `${name}${one.name}`]
      if (leftOut.test(inZip) || without.some((other) => same(file, other))) continue
      if (one.isDirectory() || (one.isSymbolicLink() && (await stat(file).catch(() => null))?.isDirectory())) yield* inside(file, `${inZip}/`, without)
      else yield [inZip, file]
    }
  }
  yield ['database.dump', dump]
  yield* inside(program, '', [backups, storage, addonsFolder])
  // They can lie on another disk. In a restored site they stand in their usual places.
  for (const [own, name] of [
    [storage, 'storage/app/private/'],
    [addonsFolder, 'addons/'],
  ] as const) {
    if (await stat(own).catch(() => null)) yield* inside(own, name, [backups])
  }
}

/** Null when the file is gone. */
async function entryOf(name: string, file: string): Promise<ZipEntry | null> {
  const unreadable = (cause: unknown) => new Error(`The file ${name} could not be read, so no backup was made.`, { cause })
  const content = createReadStream(file)
  try {
    await once(content, 'open')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw unreadable(error)
  }
  async function* bytes() {
    try {
      yield* content
    } catch (error) {
      throw unreadable(error)
    }
  }
  return ZipEntry.createStream(name, bytes())
}

export const siteBackupJob = defineJob({
  name: 'whole-site-backup-once-a-day',
  every: '*/5 * * * *',
  minutes: 60,
  when: isDue,
  run: () => makeSiteBackup(),
})
