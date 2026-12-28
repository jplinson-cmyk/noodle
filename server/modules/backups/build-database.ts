import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir, uptime } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { pipeline } from 'node:stream/promises'
import { parseEnv } from 'node:util'
import { postgres } from './postgres.ts'

/**
 * For start.ts, in the folder of the program. Builds the database once: again from database.dump in a folder that was unpacked
 * from a backup, or empty and with a first administrator in a new folder, which has no .env yet.
 *
 * It works in a folder of its own and renames it at the end, so a start that was cut off is simply tried again.
 * An existing database is never changed.
 */

/** What the person at the window has to know. Anything else is a mistake of the program. */
export class Stop extends Error {}

export const data = 'storage/postgres'
const work = `${data}-unfinished`
const mark = 'restored-from'
export const databaseLog = path.resolve('storage/logs/postgres.log')
export const firstLink = 'storage/logs/first-link.log'

export async function buildDatabase(): Promise<void> {
  // The power went away between the last two steps.
  if (existsSync(data) && existsSync('.env.new')) renameSync('.env.new', '.env')

  const isNew = !existsSync('database.dump')
  // No dump but a .env: an ordinary start. If its database is missing, starting an empty one would hide the loss.
  if (isNew && existsSync('.env')) return
  const from = isNew ? 'new' : await sha256('database.dump')
  if (existsSync(data)) {
    if (!isNew && existsSync(`${data}/${mark}`) && readFileSync(`${data}/${mark}`, 'utf8') === from) return
    throw new Stop(
      isNew
        ? 'This folder holds a database, but the settings file .env is missing. Put .env back from a backup.'
        : 'This folder already holds a Noodle with its own database. Unpack the backup in a new, empty folder.',
    )
  }
  if (!isNew && !existsSync('.env')) throw new Stop('The settings file .env is missing. It is in the backup: unpack the whole backup again in a new, empty folder.')

  console.log(isNew ? 'Making the database. This takes about a minute.' : 'Building the database again from the backup. This takes about a minute.')
  try {
    await build(isNew, isNew ? newSettings(readFileSync('.env.example', 'utf8')) : restoredSettings(readFileSync('.env', 'utf8')), from)
  } catch (error) {
    stopWork()
    const why = error instanceof Error ? error.message : String(error)
    throw new Stop(
      isNew
        ? `Noodle could not be set up. Solve this, then start it again:\n${why}`
        : `The database could not be built again. Nothing was lost: the backup is still whole.\n${why}`,
    )
  }
  console.log('Done.')
}

async function build(isNew: boolean, settings: string, from: string): Promise<void> {
  const { DB_PORT: port = '', DB_DATABASE: database = '', DB_USERNAME: user = '', DB_PASSWORD: password = '' } = parseEnv(settings)
  for (const [name, value] of Object.entries({ DB_DATABASE: database, DB_USERNAME: user })) if (!/^\w+$/.test(value)) throw new Error(`${name} is missing in the file .env.`)
  // The window was closed at the question for the administrator.
  stopWork()
  if (await answers(Number(port))) throw new Error('Another copy of Noodle is still running. Restart the PC, then open only this one.')

  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
  const admin = randomBytes(24).toString('hex')
  const secret = mkdtempSync(path.join(tmpdir(), 'noodle-'))
  try {
    writeFileSync(path.join(secret, 'password'), admin, { mode: 0o600 })
    const how = ['-U', 'postgres', '-E', 'UTF8', '--locale=C', '--locale-provider=icu', '--icu-locale=en-US', '-A', 'scram-sha-256']
    run(postgres('initdb'), ['-D', work, ...how, `--pwfile=${path.join(secret, 'password')}`])
  } finally {
    rmSync(secret, { recursive: true, force: true })
  }
  const lines = [
    '',
    '# Noodle: only this PC can connect.',
    "listen_addresses = 'localhost'",
    `port = ${port}`,
    ...(process.platform === 'win32' ? [] : ["unix_socket_directories = ''"]),
    '# Names and password hashes in a failed query stay out of the log.',
    'log_error_verbosity = terse',
    '',
  ]
  writeFileSync(`${work}/postgresql.conf`, lines.join('\n'), { flag: 'a' })
  startServer(work)

  const at = ['-w', '-h', '127.0.0.1', '-p', port]
  run(
    postgres('psql'),
    [...at, '-U', 'postgres', '-d', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1'],
    { PGPASSWORD: admin },
    `create role "${user}" login password '${password.replaceAll("'", "''")}';\ncreate database "${database}" owner "${user}";\nrevoke all on database "${database}" from public;\n`,
  )
  writeFileSync('.env.new', settings, { mode: 0o600 })
  if (isNew) await firstAdministrator({ ...parseEnv(settings) })
  else {
    const own = { PGPASSWORD: password }
    run(postgres('pg_restore'), [...at, '-U', user, '-d', database, '--no-owner', '--single-transaction', '--exit-on-error', 'database.dump'], own)
    // A device that was logged out after this backup must not come back in through "Keep me logged in".
    run(postgres('psql'), [...at, '-U', user, '-d', database, '-q', '-v', 'ON_ERROR_STOP=1', '-c', 'update users set remember_token = null'], own)
  }

  run(postgres('pg_ctl'), ['stop', '-w', '-m', 'fast', '-D', work])
  writeFileSync(`${work}/${mark}`, from)
  await rename(work, data)
  renameSync('.env.new', '.env')
}

const stopWork = () => {
  if (runs(work)) spawnSync(postgres('pg_ctl'), ['stop', '-w', '-m', 'immediate', '-D', work], { stdio: 'ignore', windowsHide: true })
}

// ---- Settings

/** One line of the settings with another value. */
function set(settings: string, name: string, value: string): string {
  const line = new RegExp(`^${name}=.*$`, 'm')
  return line.test(settings) ? settings.replace(line, () => `${name}=${value}`) : `${settings.trimEnd()}\n${name}=${value}\n`
}

/** 5432 is where a PostgreSQL that is there for other programs already listens. */
const ownPort = (settings: string) => (['', '5432'].includes(parseEnv(settings).DB_PORT ?? '') ? set(settings, 'DB_PORT', '5433') : settings)

/** The settings of a new site: the example file with its own key and password. */
export function newSettings(example: string): string {
  const own = {
    APP_ENV: 'production',
    APP_KEY: `base64:${randomBytes(32).toString('base64')}`,
    DB_HOST: '127.0.0.1',
    DB_PASSWORD: randomBytes(24).toString('hex'),
    LOG_LEVEL: 'warn',
  }
  return ownPort(Object.entries(own).reduce((settings, [name, value]) => set(settings, name, value), example))
}

/** The files are in this folder now, wherever they were. A copy must never change those of the real site. */
export function restoredSettings(old: string): string {
  const { DB_USERNAME, DB_PASSWORD } = parseEnv(old)
  const own = {
    DB_HOST: '127.0.0.1',
    STORAGE_FOLDER: 'storage/app/private',
    ADDONS_FOLDER: 'addons',
    // The server of the site may have done without. This one has its own administrator with that name.
    ...((!DB_USERNAME || DB_USERNAME === 'postgres') && { DB_USERNAME: 'noodle' }),
    ...(!DB_PASSWORD && { DB_PASSWORD: randomBytes(24).toString('hex') }),
  }
  const settings = Object.entries(own).reduce((settings, [name, value]) => set(settings, name, value), old)
  // Its backups go to a folder of their own. Otherwise a copy opened to look something up would count as today's backup of the real site.
  const now = new Date().toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')
  return ownPort(settings.replace(/^(BACKUP_FOLDER=["'`]?[^"'`\r\n]+?)([/\\]restored-[\d-]+)?(["'`]?[ \t]*\r?)$/m, (_, start, __, end) => `${start}/restored-${now}${end}`))
}

// ---- The first administrator

/** Asks until there is one. start.ts opens the link where they choose a password. */
async function firstAdministrator(settings: NodeJS.Dict<string>): Promise<void> {
  console.log('\nWho is the administrator of this site?')
  const window = createInterface({ input: process.stdin })
  const answersGiven = window[Symbol.asyncIterator]()
  const ask = async (question: string): Promise<string> => {
    process.stdout.write(question)
    const { value, done } = await answersGiven.next()
    if (done) throw new Error('Nobody answered.')
    return value.trim()
  }
  try {
    for (;;) {
      const [name, email] = [await ask('Your full name: '), await ask('Your email address: ')]
      const { status, stdout, stderr } = spawnSync(process.execPath, ['server/admin.ts', name, email], {
        env: { ...process.env, ...settings },
        encoding: 'utf8',
        windowsHide: true,
      })
      // Without the line that is for who types the command.
      console.log(`\n${status === 0 ? stdout.trim() : stderr.trim().replace(/: node .*$/, '.')}\n`)
      if (status !== 0) continue
      const [link] = /https?:\/\/\S+/.exec(stdout) ?? []
      if (link) writeFileSync(firstLink, link, { mode: 0o600 })
      return
    }
  } finally {
    window.close()
  }
}

// ---- Small things

function run(program: string, args: string[], more: NodeJS.ProcessEnv = {}, input = ''): void {
  const { status, error, stdout, stderr } = spawnSync(program, args, { env: { ...process.env, ...more }, input, encoding: 'utf8', windowsHide: true })
  if (error) throw error
  if (status !== 0) throw new Error(`${path.parse(program).name}: ${`${stdout}\n${stderr}`.trim()}`)
}

/** Starts PostgreSQL and waits until it is there. It goes on when the window closes, because nothing of it belongs to this window. After a power cut it first puts its files right, and that can take minutes. */
export function startServer(folder: string): void {
  const { status } = spawnSync(postgres('pg_ctl'), ['start', '-w', '-t', '600', '-D', folder, '-l', databaseLog], { stdio: 'ignore', windowsHide: true })
  if (status === 0) return
  const last = existsSync(databaseLog) ? readFileSync(databaseLog, 'utf8').trim().split(/\r?\n/).slice(-3).join('\n') : ''
  throw new Stop(`The database could not be started. The file ${databaseLog} has more about it:\n${last}`)
}

/** Whether the server that has its data in this folder runs. Its note stays there after a power cut, and another program can have its number by now. */
export function runs(folder: string): boolean {
  if (!existsSync(`${folder}/postmaster.pid`)) return false
  const [pid = '', , started = ''] = readFileSync(`${folder}/postmaster.pid`, 'utf8').split(/\r?\n/)
  if (!/^\d+$/.test(pid)) return false
  // From before the PC was switched on. A minute of doubt, because clocks are put right.
  if (Number(started) < Date.now() / 1000 - uptime() - 60) return false
  const [program, args] = process.platform === 'win32' ? ['tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']] : ['ps', ['-p', pid, '-o', 'comm=']]
  return /postgres/i.test(spawnSync(program as string, args as string[], { encoding: 'utf8', windowsHide: true }).stdout ?? '')
}

/** Whether something listens at this port. */
export const answers = (port: number, host = '127.0.0.1'): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = connect({ port, host, timeout: 2000 })
    const end = (yes: boolean) => {
      socket.destroy()
      resolve(yes)
    }
    socket.once('connect', () => end(true))
    socket.once('error', () => end(false))
    socket.once('timeout', () => end(false))
  })

async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/** A virus scanner can hold a folder for a moment. */
async function rename(from: string, to: string): Promise<void> {
  for (let left = 20; ; left--) {
    try {
      return renameSync(from, to)
    } catch (error) {
      if (left === 0) throw error
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }
}
