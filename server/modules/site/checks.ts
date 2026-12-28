import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { sql } from 'kysely'
import { config, root } from '../../config.ts'
import type { PersonContext } from '../../core/context.ts'
import { mailWorks } from '../../core/mail.ts'
import { appKey } from '../../core/secret.ts'
import { settings } from '../../core/settings.ts'
import { time } from '../../core/time.ts'
import { passwordRules } from '../accounts/passwords.ts'
import { workerRuns } from './tasks.ts'

/** What the page "Security checks" and the notices of Site administration say about this site. */

export type Check = { key: string; title: string; status: 'ok' | 'warning' | 'critical'; detail: string /** The page that fixes it. */; url?: string }
/** What is wrong with it, or null, and what stands there when nothing is. */
type Found = [problem: string | null, fine: string, worse?: Check['status']]

const page = (name: string) => `/admin/settings/${name}`

export async function securityChecks(ctx: PersonContext): Promise<Check[]> {
  const serious = config.production ? 'critical' : 'warning'
  const check = (key: string, title: string, [problem, fine, worse = 'warning']: Found, url?: string): Check => ({
    key,
    title,
    status: problem ? worse : 'ok',
    detail: problem ?? fine,
    url,
  })
  const headers = ctx.web?.request.headers ?? {}
  const behindProxy = headers['x-forwarded-for'] !== undefined || headers.forwarded !== undefined

  return [
    check('https', 'Secure connection (HTTPS)', [
      ctx.web?.request.protocol === 'https' ? null : 'Passwords travel unencrypted. Install a certificate and open the site with https.',
      'Pages are sent encrypted.',
      serious,
    ]),
    check('mode', 'Test mode', [
      config.production ? null : 'The site runs in test mode, which has weaker rules. Set APP_ENV to production in the .env file on the server.',
      'The site runs with the full rules.',
    ]),
    check('public', 'Server files', publicFiles()),
    check('key', 'Key of the site', [
      keyProblem(),
      'The site has its own key. Keep a copy of the .env file in a safe place: without the key nobody can read what is encrypted in a backup.',
      'critical',
    ]),
    check('proxy', 'Address of visitors', [
      behindProxy && config.proxies.length === 0
        ? 'A web server stands in front of the site, and the site does not know it. All visitors seem to have one address, so a few wrong passwords can lock everyone out. Set TRUSTED_PROXIES in the .env file on the server to the address of that web server.'
        : config.proxies.some((address) => address.endsWith('/0'))
          ? 'TRUSTED_PROXIES in the .env file on the server names every address there is, so anybody can pretend to come from another one. Name only the web server in front of the site.'
          : null,
      'The site knows from which address people come.',
    ]),
    check('database', 'Database account', await databaseAccount(ctx)),
    // Windows has no such account.
    ...(process.getuid
      ? [
          check('account', 'Account of the program', [
            process.getuid() === 0 ? 'The program runs as root, so a mistake in it could change the whole server. Start it with an account of its own.' : null,
            'The program runs with an account of its own.',
          ]),
        ]
      : []),
    check('admins', 'Two-step sign-in for administrators', await administrators(ctx), page('sign-in')),
    check('password', 'Password rules', await passwords(ctx), page('security')),
    check('registration', 'Registration', await registration(ctx), page('sign-in')),
    check(
      'mail',
      'Email',
      [mailWorks ? null : 'Email is only written to a file on the server, so invitations and password links reach nobody.', 'The site sends email.'],
      '/admin/mail',
    ),
    check(
      'tasks',
      'Scheduled tasks',
      [
        (await workerRuns(ctx)) ? null : 'No task has run in the last 24 hours. Reminders, backups and clean-up depend on them. The worker has to run on the server, too.',
        'A task ran in the last 24 hours.',
      ],
      '/admin/tasks',
    ),
    check('backup', 'Backup of the whole site', await siteBackup(ctx), '/admin/tasks'),
  ]
}

export const failingChecks = async (ctx: PersonContext): Promise<Check[]> => (await securityChecks(ctx)).filter((check) => check.status !== 'ok')

/** Everything in "dist" can be opened by everybody. */
function publicFiles(): Found {
  const screens = path.join(root, 'dist')
  const inside = (folder: string) => !path.relative(screens, folder).startsWith('..') && !path.isAbsolute(path.relative(screens, folder))
  const fine = 'Nothing private is in the public folder.'
  if (existsSync(path.join(screens, '.env'))) return ['A .env file is in the public folder. Remove it and change every password in it.', fine, 'critical']
  const open = [config.storage, config.addonsFolder, ...(config.backupFolder ? [path.resolve(root, config.backupFolder)] : [])].some(inside)
  return [open ? 'Files of people, backups or plugins are in the public folder. Choose another folder for them in the .env file on the server.' : null, fine, 'critical']
}

function keyProblem(): string | null {
  try {
    appKey()
    return null
  } catch (error) {
    return `${(error as Error).message} Until then two-step sign-in, uploads and enrolment keys do not work.`
  }
}

/** With such an account a mistake in the program could reach every database on that server, and its files. */
async function databaseAccount(ctx: PersonContext): Promise<Found> {
  const { rows } = await sql<{ superuser: boolean }>`select rolsuper as superuser from pg_roles where rolname = current_user`.execute(ctx.db)
  return [
    rows[0]?.superuser ? 'The site uses a database account that may do everything on the database server. Give it an account that owns only its own database.' : null,
    'The site can only reach its own database.',
  ]
}

async function administrators(ctx: PersonContext): Promise<Found> {
  const { count } = await ctx.db
    .selectFrom('users')
    .select((e) => e.fn.countAll<number>().as('count'))
    .where('site_role', '=', 'admin')
    .where('suspended_at', 'is', null)
    .where('two_factor_confirmed_at', 'is', null)
    .executeTakeFirstOrThrow()
  const without = Number(count)
  return [without === 0 ? null : without === 1 ? '1 administrator has not set it up.' : `${without} administrators have not set it up.`, 'All of them do.']
}

async function passwords(ctx: PersonContext): Promise<Found> {
  const { min, breached } = await passwordRules(ctx)
  if (min === 0) return ['Not enforced yet. Save the site security settings once to switch them on.', '']
  const words = `Shortest password: ${min} characters. Leaked passwords are ${breached ? 'refused' : 'accepted'}.`
  return [min >= 12 && breached ? null : words, words]
}

async function registration(ctx: PersonContext): Promise<Found> {
  if (!(await settings.get(ctx, 'registration_open'))) return [null, 'Only invited people can join.']
  return [
    (await settings.get(ctx, 'allowed_email_domains')) ? null : 'Anyone with an email address can create an account. Limit it to your own email domains.',
    'Open for the allowed email domains only.',
  ]
}

const day = 24 * 3600 * 1000

async function siteBackup(ctx: PersonContext): Promise<Found> {
  // A relative folder starts at the program, as where the backups are made.
  const backupFolder = config.backupFolder && path.resolve(root, config.backupFolder)
  if (!backupFolder) return ['No backup is made. Set BACKUP_FOLDER in the .env file on the server to a folder on another disk.', '']
  const [here, there] = await Promise.all([stat(root), stat(backupFolder).catch(() => null)])
  if (!there?.isDirectory()) return [`The folder ${backupFolder} cannot be reached. Is the disk connected?`, '']

  const made = await Promise.all(
    (await readdir(backupFolder))
      .filter((name) => /^noodle-\d{4}-\d\d-\d\d-\d{6}\.zip$/.test(name))
      .map(async (name) => (await stat(path.join(backupFolder, name))).mtime.getTime()),
  )
  // One from the future was made while the clock was wrong.
  const last = Math.max(0, ...made.filter((moment) => moment <= Date.now() + day / 24))
  if (last === 0) return ['There is none yet. The first one is made within a few minutes while the scheduled tasks run. If this stays, see the result there.', '']
  if (here.dev === there.dev)
    return ['The backups are on the same disk as the site, so one broken disk takes both. Set BACKUP_FOLDER in the .env file on the server to a folder on another disk.', '']
  const words = `The last one was made on ${await time.show(ctx, new Date(last))}.`
  return [last < Date.now() - 2 * day ? `${words} There should be one every day.` : null, words]
}
