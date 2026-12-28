import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { zipSync } from 'fflate'
import { sql } from 'kysely'
import { afterAll, beforeEach } from 'vitest'
import { config } from '../../server/config.ts'
import type { Db } from '../../server/db/client.ts'
import { official, openPackage, sumOf } from '../../server/modules/addons/package.ts'
import { saveState } from '../../server/modules/addons/state.ts'

/** Small plugins and themes in a folder of their own, so these tests need none of the real ones. Every id starts with "sample" or "calm". */

export const temp = mkdtempSync(path.join(tmpdir(), 'noodle-addons-'))
config.addonsFolder = path.join(temp, 'addons')
config.addons = true
official.file = path.join(temp, 'official.json')
afterAll(() => rmSync(temp, { recursive: true, force: true, maxRetries: 5 }))
beforeEach(() => {
  rmSync(config.addonsFolder, { recursive: true, force: true, maxRetries: 5 })
  writeFileSync(official.file, '{}')
})

export type Files = Record<string, string>
const core = '../../../../server/core'

/** A whole plugin: an activity type, a page, a table and a dashboard block. */
export function plugin(id: string, { version = '1.0.0', needs = '1.0.0', ...files }: { version?: string; needs?: string } & Record<string, string | null> = {}): Files {
  const about = { id, name: `Sample ${id}`, kind: 'plugin', version, needs, description: 'Does something small.', author: 'Noodle', licence: 'MIT' }
  const all = {
    'noodle.json': JSON.stringify(about),
    'README.md': 'About it.',
    'LICENSE.txt': 'MIT',
    'server/module.ts': `import { defineModule } from '${core}/module.ts'
      import { person, router } from '${core}/trpc.ts'
      import { kind } from './kind.ts'
      export default defineModule({
        name: '${id}',
        router: router({ hello: person.query((): string => 'Hello from the sample') }),
        activityTypes: [kind],
        blocks: [{ key: '${id}', label: 'Sample' }],
        menus: { person: [{ label: 'Sample', url: '/addons/${id}/mine', order: 55 }] },
        contentTables: { ${id}_items: ['activities', 'activity_id'] } as object,
      })`,
    'server/kind.ts': `import { z } from 'zod'
      import { defineActivityType } from '${core}/activities.ts'
      export const kind = defineActivityType<object>({
        key: '${id}', label: 'Sample', description: 'Sample', icon: 'trophy', category: 'other',
        defaults: {}, settings: z.object({}), load: async () => ({}), save: async () => {},
      })`,
    'migrations/0001_tables.sql': table(`${id}_items`),
    'web/screens.js': 'export default { routes: [] }',
    ...files,
  }
  return Object.fromEntries(Object.entries(all).filter((file): file is [string, string] => file[1] !== null))
}

export const table = (name: string) => `create table ${name} (id bigserial primary key, activity_id bigint not null references activities (id));`

const colours = {
  light: { accent: '#1761a8', link: '#1761a8', paper: '#f7f9fb', surface: '#ffffff', sunk: '#f3f6f9', ink: '#1c2229', muted: '#5f6b77', line: '#dbe1e7' },
  dark: { accent: '#1f66ad', link: '#8cc0f0', paper: '#161a1f', surface: '#1f252b', sunk: '#262d34', ink: '#f1f4f7', muted: '#b4bfca', line: '#3b454f' },
  choices: { topbar: 'plain', corners: 'small', width: 'column', cards: 'line', heading: 'plain', font: 'standard', login: 'split' },
}

export function theme(id: string, { version = '1.0.0', needs = '1.0.0', ...change }: { version?: string; needs?: string } & Record<string, unknown> = {}): Files {
  const about = {
    id,
    name: `Look ${id}`,
    kind: 'theme',
    version,
    needs,
    description: 'Calm blue.',
    author: 'Noodle',
    licence: 'MIT',
    theme: { ...structuredClone(colours), ...change },
  }
  return { 'README.md': 'About it.', 'LICENSE.txt': 'MIT', 'noodle.json': JSON.stringify(about) }
}

/** By path. They stand in the folder `top`, unless that is empty. */
export const zip = (files: Files, top = ''): Buffer =>
  Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [`${top && `${top}/`}${name}`, Buffer.from(content)]))))

export function save(name: string, content: string | Buffer): string {
  const file = path.join(temp, name)
  writeFileSync(file, content)
  return file
}

/** Puts the sum of these files in the list of published plugins, the way dev/addons.ts does. */
export async function publish(id: string, files: Files): Promise<Buffer> {
  const packed = zip(files, id)
  const addon = await openPackage(save('published.zip', packed))
  const list = JSON.parse(readFileSync(official.file, 'utf8'))
  list[id] = { ...list[id], [addon.manifest.version]: sumOf(addon) }
  writeFileSync(official.file, JSON.stringify(list))
  return packed
}

/** As if somebody unpacked it there by hand. */
export function place(id: string, files: Files, on = false): void {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(config.addonsFolder, id, name)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
  if (on) saveState(id, { on: true, version: JSON.parse(files['noodle.json'] ?? '').version, failed: null })
}

export const isThere = (...name: string[]) => existsSync(path.join(config.addonsFolder, ...name))
export const read = (...name: string[]) => readFileSync(path.join(config.addonsFolder, ...name), 'utf8')

export const hasTable = async (db: Db, name: string): Promise<boolean> =>
  (await sql<{ found: boolean }>`select to_regclass(${name}) is not null as found`.execute(db)).rows[0]?.found === true

/** The database is used again by other tests, and kit.clean() keeps tables. */
export async function dropTables(db: Db, start = 'sample'): Promise<void> {
  const { rows } = await sql<{ name: string }>`select tablename as name from pg_tables where schemaname = 'public' and starts_with(tablename, ${start})`.execute(db)
  if (rows.length > 0) await sql`drop table ${sql.join(rows.map((row) => sql.table(row.name)))} cascade`.execute(db)
  await sql`delete from noodle_migrations where name like '%/%'`.execute(db)
}
