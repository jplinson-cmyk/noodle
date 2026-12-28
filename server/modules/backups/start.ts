import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { parseEnv } from 'node:util'

/**
 * What start-noodle.cmd and start-noodle.sh do: gets the packages, makes the database at the first start, and keeps PostgreSQL, the
 * web program and the worker running. With "web" it opens no browser.
 *
 * Only what Node has itself, because it runs before the packages are there.
 */

process.chdir(path.resolve(import.meta.dirname, '../../..'))
mkdirSync('storage/logs', { recursive: true })
const { answers, buildDatabase, data, firstLink, Stop, startServer } = await import('./build-database.ts')
const { postgres } = await import('./postgres.ts')
const opens = process.argv[2] !== 'web'

try {
  const isFirst = await lock()
  if (!isFirst) {
    if (!(await isUp())) throw new Stop('Another window is already starting Noodle. Wait for that one.')
    show(address())
    process.exit(0)
  }
  getPackages()
  if (!existsSync('dist/index.html')) throw new Stop('The folder dist with the screens of Noodle is missing. Download Noodle again from its releases page and unpack all of it.')
  checkPostgres()
  await buildDatabase()
  await startPostgres()
  if (await isUp()) {
    // A second one would do every planned job twice.
    show(address())
    process.exit(0)
  }
  keepRunning()
} catch (error) {
  console.error(`\n${error instanceof Stop ? error.message : error instanceof Error ? error.stack : error}\n`)
  process.exit(1)
}

/** The first window of this folder has it until it ends, however it ends. */
function lock(): Promise<boolean> {
  const name = `noodle-${createHash('sha256').update(process.cwd().toLowerCase()).digest('hex').slice(0, 16)}`
  const isWindows = process.platform === 'win32'
  const place = isWindows ? `\\\\.\\pipe\\${name}` : path.join(os.tmpdir(), `${name}.sock`)
  return new Promise((resolve) => {
    const server = createServer((socket) => socket.end())
    server.on('listening', () => {
      server.unref()
      resolve(true)
    })
    server.once('error', () => {
      if (isWindows) return resolve(false)
      // Elsewhere it is a file, and that stays when the power goes away.
      const other = connect(place, () => resolve(false))
      other.once('error', () => {
        rmSync(place, { force: true })
        server.listen(place)
      })
    })
    server.listen(place)
  })
}

/** At the first start, after a new version, and after a start that was cut off. */
function getPackages(): void {
  type Lock = { packages: Record<string, { version?: string; dev?: boolean; optional?: boolean; devOptional?: boolean }> }
  const read = (file: string): Lock => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { packages: {} })
  const wanted = read('package-lock.json').packages
  // npm writes this one when everything is there.
  const here = read('node_modules/.package-lock.json').packages
  const lacks = Object.entries(wanted).some(([name, one]) => name !== '' && !one.dev && !one.optional && !one.devOptional && here[name]?.version !== one.version)
  if (!lacks) return
  console.log('Getting the packages Noodle needs. This takes a minute or two, and only happens now.')
  const { status } = spawnSync('npm ci --omit=dev --no-audit --no-fund', { shell: true, stdio: ['ignore', 'inherit', 'inherit'] })
  if (status !== 0) throw new Stop('The packages could not be downloaded. Check the internet connection, then start Noodle again.')
}

function checkPostgres(): void {
  const { stdout } = spawnSync(postgres('initdb'), ['--version'], { encoding: 'utf8', windowsHide: true })
  if (/ 16\b/.test(stdout ?? '')) return
  const how: Partial<Record<NodeJS.Platform, string>> = {
    win32: 'winget install --id PostgreSQL.PostgreSQL.16 --interactive',
    darwin: 'brew install postgresql@16',
    linux: 'sudo apt install postgresql-16',
  }
  throw new Stop(`Noodle needs PostgreSQL 16. Install it with this command, then start Noodle again:\n  ${how[process.platform] ?? 'https://www.postgresql.org/download/'}`)
}

function setting(name: string): string | undefined {
  return process.env[name] || (existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8'))[name] : undefined) || undefined
}

/** Noodle's own PostgreSQL. It keeps running quietly until the PC shuts down. */
async function startPostgres(): Promise<void> {
  const [host, port] = [setting('DB_HOST') ?? '127.0.0.1', Number(setting('DB_PORT') ?? 5432)]
  const isThere = await answers(port, host)
  if (!existsSync(data)) {
    // A site can use another server for its database.
    if (isThere) return
    throw new Stop(`The database of this site is not here. There is no folder ${data}, and nothing answers at ${host}:${port}.`)
  }
  const isOurs = runsOurs()
  if (isThere && isOurs) return
  if (isThere) throw new Stop('Another copy of Noodle is still running. Restart the PC, then open only this one.')
  // After a power cut this file is still there. PostgreSQL would not start when another program has its old number by now.
  if (!isOurs) rmSync(`${data}/postmaster.pid`, { force: true })
  startServer(data)
}

/** Whether the server that wrote this file still runs. */
function runsOurs(): boolean {
  if (!existsSync(`${data}/postmaster.pid`)) return false
  const [pid = '', , started = ''] = readFileSync(`${data}/postmaster.pid`, 'utf8').split(/\r?\n/)
  if (!/^\d+$/.test(pid)) return false
  // From before the PC was switched on. A minute of doubt, because clocks are put right.
  if (Number(started) < Date.now() / 1000 - os.uptime() - 60) return false
  const [program, args] = process.platform === 'win32' ? ['tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']] : ['ps', ['-p', pid, '-o', 'comm=']]
  return /postgres/i.test(spawnSync(program as string, args as string[], { encoding: 'utf8', windowsHide: true }).stdout ?? '')
}

// ---- The web program and the worker

function port(): string {
  return setting('PORT') ?? '8090'
}
function address(): string {
  return new URL(setting('APP_URL') ?? `http://localhost:${port()}`).origin
}
function isUp(): Promise<boolean> {
  return fetch(`http://localhost:${port()}/up`, { signal: AbortSignal.timeout(10_000) }).then(
    (answer) => answer.ok,
    () => false,
  )
}

function show(url: string): void {
  console.log(`\nNoodle is open at ${address()}`)
  if (!opens) return
  const [program, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]]
  // A server without a screen has no browser.
  spawn(program as string, args as string[], { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref()
}

function keepRunning(): void {
  const file = 'storage/logs/noodle.log'
  if (existsSync(file) && statSync(file).size > 20 * 1024 ** 2) renameSync(file, 'storage/logs/noodle-old.log')
  const log = openSync(file, 'a')
  const running = new Set<ChildProcess>()
  let [isReady, isStopping, failures] = [false, false, 0]

  const keep = (program: string) => {
    const begun = Date.now()
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', program], { stdio: ['ignore', log, log] })
    running.add(child)
    child.once('exit', () => {
      running.delete(child)
      if (isStopping) return void (running.size === 0 && process.exit())
      if (!isReady && ++failures === 5) {
        console.error(`\nNoodle does not start. The end of the file ${path.resolve(file)} says why:\n${readFileSync(file, 'utf8').trim().split('\n').slice(-5).join('\n')}\n`)
        stop(1)
      }
      // The worker ends by itself after a change of plugins, so that it reads the new files.
      setTimeout(() => isStopping || keep(program), Date.now() - begun > 60_000 ? 2000 : 5000)
    })
  }
  const stop = (code: number) => {
    isStopping = true
    process.exitCode = code
    if (running.size === 0) process.exit()
    for (const child of running) child.kill()
  }
  // Ctrl+C goes to all three, and each of them finishes what it is doing.
  process.on('SIGINT', () => {
    isStopping = true
    if (running.size === 0) process.exit()
  })
  process.on('SIGTERM', () => stop(0))

  console.log('Starting Noodle ...')
  keep('server/main.ts')
  keep('server/worker.ts')
  const look = async () => {
    if (isStopping) return
    if (!(await isUp())) return void setTimeout(look, 500)
    isReady = true
    // At the first start: the page where the administrator chooses a password.
    const link = existsSync(firstLink) ? readFileSync(firstLink, 'utf8').trim() : ''
    rmSync(firstLink, { force: true })
    show(link || address())
    console.log('Close this window to stop it.')
  }
  look()
}
