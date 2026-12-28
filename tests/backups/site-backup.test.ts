import { execFileSync } from 'node:child_process'
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ZipFile } from 'node:zlib'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { config } from '../../server/config.ts'
import { postgres } from '../../server/modules/backups/postgres.ts'
import { isDue, makeSiteBackup } from '../../server/modules/backups/site-backup.ts'
import { type Kit, makeKit } from '../kit/index.ts'

const task = 'whole-site-backup-once-a-day'
const hour = 3600 * 1000
let t: Kit
let root: string
let site: string
let folder: string
const { port } = config.database

const put = (file: string, content = 'x') => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content)
  return file
}
const kept = () => globSync('*', { cwd: folder }).sort()
const nameAt = (time: number) => `noodle-${new Date(time).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')}.zip`

beforeEach(async () => {
  t = await makeKit()
  root = mkdtempSync(path.join(os.tmpdir(), 'noodle-test-'))
  site = path.join(root, 'site')
  folder = path.join(root, 'kept')
  config.backupFolder = folder
  put(path.join(config.storage, 'files/essay.pdf'), 'essay')
  put(path.join(config.storage, 'uploads/half'))
})
afterEach(() => {
  config.backupFolder = ''
  config.database.port = port
  vi.useRealTimers()
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

test('a backup holds what is needed to start again and nothing else', async () => {
  const needed = ['.env', 'server/main.ts', 'dist/index.html', 'package-lock.json', 'start-noodle.cmd', 'storage/readme.txt']
  const extra = [
    ...['node_modules/big.js', '.git/HEAD', 'database.dump', '.env.new', 'storage/postgres/base', 'storage/postgres-unfinished/base'],
    ...['storage/backups/old.zip', 'storage/logs/noodle.log', 'storage/framework/views/page.php'],
  ]
  for (const file of [...needed, ...extra]) put(path.join(site, file), file)
  const student = await t.make.user({ name: 'Kim Reyes' })
  await t.make.session({ user_id: student.id })
  expect(await isDue(t.ctx)).toBe(true)

  const file = await makeSiteBackup(site)
  const zip = await ZipFile.open(file)
  const names = [...zip.keys()]
  const dump = await (await zip.get('database.dump')).content()
  await zip.close()
  expect(names.filter((name) => !name.startsWith('addons/')).sort()).toEqual([...needed, 'database.dump', 'storage/app/private/files/essay.pdf'].sort())

  // The dump is one that PostgreSQL can read. Nobody stays logged in.
  const at = put(path.join(root, 'dump'), '')
  writeFileSync(at, dump)
  const sqlOf = (table: string) => execFileSync(postgres('pg_restore'), ['-f', '-', '-a', '-t', table, at], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  expect(sqlOf('users')).toContain('Kim Reyes')
  expect(sqlOf('sessions')).not.toContain('COPY')

  expect(kept()).toEqual(['how-to-restore.txt', path.basename(file)])
  expect(await isDue(t.ctx)).toBe(false)
  await t.at(new Date(Date.now() + 21 * hour))
  expect(await isDue(t.ctx)).toBe(true)
}, 30_000)

test.runIf(process.platform === 'win32')(
  'Windows itself can unpack it',
  async () => {
    put(path.join(site, 'server/main.ts'), 'main')
    const file = await makeSiteBackup(site)
    const to = path.join(root, 'unpacked')
    mkdirSync(to)
    // What "Extract All" uses. 4 + 16: no window, no questions.
    const script = `$shell = New-Object -ComObject Shell.Application; $shell.NameSpace('${to}').CopyHere($shell.NameSpace('${file}').Items(), 20)`
    execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script])
    expect(readFileSync(path.join(to, 'server/main.ts'), 'utf8')).toBe('main')
    expect(readFileSync(path.join(to, 'storage/app/private/files/essay.pdf'), 'utf8')).toBe('essay')
  },
  60_000,
)

test('a failed backup is recorded, leaves nothing, keeps the old ones, and is tried again after an hour', async () => {
  const old = put(path.join(folder, 'noodle-2020-01-01-000000.zip'))
  config.database.port = 1
  await expect(t.jobs.run(task)).rejects.toThrow(/onnection/)
  expect(kept()).toEqual([path.basename(old)])
  expect(await isDue(t.ctx)).toBe(false)
  await t.at(new Date(Date.now() + 61 * 60_000))
  expect(await isDue(t.ctx)).toBe(true)
})

test('one that was cut off is tried again after an hour, too', async () => {
  await t.make.scheduledRun({ task, started_at: new Date(), ok: null })
  expect(await isDue(t.ctx)).toBe(false)
  await t.at(new Date(Date.now() + 61 * 60_000))
  expect(await isDue(t.ctx)).toBe(true)
})

test('a file that cannot be read is named', async () => {
  const locked = put(path.join(site, 'server/main.ts'))
  const windows = process.platform === 'win32'
  if (windows) execFileSync('icacls', [locked, '/deny', '*S-1-1-0:(R)'])
  else execFileSync('chmod', ['000', locked])
  try {
    await expect(makeSiteBackup(site)).rejects.toThrow('The file server/main.ts could not be read, so no backup was made.')
    expect(kept()).toEqual([])
  } finally {
    if (windows) execFileSync('icacls', [locked, '/remove:d', '*S-1-1-0'])
  }
})

test('the date in the name counts, not that of the file, and one from the future does not stop the next ones', async () => {
  folder += ' [usb]'
  config.backupFolder = folder
  put(path.join(site, 'x'))
  const now = Date.now()
  // Copied today, made a month ago.
  put(path.join(folder, nameAt(now - 30 * 24 * hour)))
  put(path.join(folder, nameAt(now + 365 * 24 * hour)))
  expect(await isDue(t.ctx)).toBe(true)
  await makeSiteBackup(site)
  expect(await isDue(t.ctx)).toBe(false)
})

test('two weeks are kept, and other files are left alone', async () => {
  put(path.join(site, 'x'))
  const now = Date.now()
  const mine = put(path.join(folder, 'noodle-holiday.zip'))
  const [half, running] = ['unfinished-1.zip', 'unfinished-2.zip'].map((name) => put(path.join(folder, name))) as [string, string]
  utimesSync(half, new Date(now - 7 * hour), new Date(now - 7 * hour))
  for (let days = 1; days <= 20; days++) put(path.join(folder, nameAt(now - days * 24 * hour)))
  await makeSiteBackup(site)

  expect([existsSync(mine), existsSync(half), existsSync(running)]).toEqual([true, false, true])
  const left = kept().filter((name) => /^noodle-2/.test(name))
  expect(left).toHaveLength(15)
  expect(left[0]).toBe(nameAt(now - 14 * 24 * hour))
})

test('without a folder there is none, and "Run now" says why', async () => {
  config.backupFolder = ''
  expect(await isDue(t.ctx)).toBe(false)
  await expect(makeSiteBackup(site)).rejects.toThrow('No backup folder is set.')
})
