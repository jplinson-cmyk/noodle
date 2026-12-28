import { readdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { sql } from 'kysely'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { systemContext } from '../../server/core/context.ts'
import { settings } from '../../server/core/settings.ts'
import { connect } from '../../server/db/client.ts'
import { readState } from '../../server/modules/addons/state.ts'
import { downloads } from '../../shared/addons.ts'
import { type Kit, makeKit, type Row, testPassword } from '../kit/index.ts'
import { dropTables, type Files, hasTable, isThere, place, plugin, publish, table, theme, zip } from './samples.ts'

let t: Kit
let admin: Row<'users'>
beforeEach(async () => {
  t = await makeKit()
  admin = await t.make.administrator()
})
afterEach(() => dropTables(t.db))

type Change = { data?: boolean; confirm?: string; password?: string }
const api = () => t.as(admin).addons
const install = async (file: Buffer, password = testPassword) => api().install({ file: await t.http(admin).upload('addon.zip', file), password })
const change = (id: string, to: 'on' | 'off' | 'remove', { data = false, confirm = '', password = testPassword }: Change = {}) => api().change({ id, to, data, confirm, password })
const refusal = (message: string) => ({ code: 'CONFLICT', message: expect.stringContaining(message) })
const wrong = (field: string) => ({ cause: { fields: { [field]: expect.any(String) } } })
const events = async () =>
  (await t.db.selectFrom('audit_events').select(['name', 'data']).where('name', 'like', 'addon.%').orderBy('id').execute()).map(({ name, data }) => [name, data])
const on = (version = '1.0.0') => ({ on: true, version, failed: null })

async function nothingInstalled(id: string) {
  expect(readState()).toEqual({})
  expect(isThere(id)).toBe(false)
  expect(await hasTable(t.db, `${id}_items`)).toBe(false)
  expect(await events()).toEqual([])
  expect(leftovers()).toEqual([])
}
const leftovers = () => (isThere() ? readdirSync(config.addonsFolder) : []).filter((name) => name.startsWith('.'))
/** Everything one plugin needs to be there. */
async function installed(id = 'sample', files: Files = plugin(id)) {
  const file = await publish(id, files)
  await install(file)
  return file
}

test('a published plugin is installed and is on', async () => {
  const file = await publish('sample', plugin('sample'))
  expect(await api().list()).toMatchObject({ on: true, unreadable: false, addons: [] })

  expect(await install(file)).toEqual({ message: 'Sample sample is installed and on.', restarts: false })
  expect(readState()).toEqual({ sample: on() })
  expect(await hasTable(t.db, 'sample_items')).toBe(true)
  expect(isThere('sample', 'server/kind.ts')).toBe(true)
  expect(leftovers()).toEqual([])
  expect(await events()).toEqual([['addon.installed', { id: 'sample', version: '1.0.0' }]])
  expect((await api().list()).addons).toEqual([
    { id: 'sample', kind: 'plugin', name: 'Sample sample', description: 'Does something small.', author: 'Noodle', version: '1.0.0', on: true, problem: null },
  ])
  expect(downloads).toMatch(/^https:\/\/github\.com\/.+\/releases$/)
})

test('a plugin that was not published or was changed is refused', async () => {
  const files = plugin('sample')
  await expect(install(zip(files, 'sample'))).rejects.toMatchObject(refusal('This is not a plugin published with Noodle.'))
  await publish('sample', files)
  await expect(install(zip({ ...files, 'server/kind.ts': `${files['server/kind.ts']} ` }, 'sample'))).rejects.toMatchObject(refusal('not a plugin published'))
  // The same files under a number that was never published.
  await expect(install(zip(plugin('sample', { version: '1.0.1' }), 'sample'))).rejects.toMatchObject(refusal('not a plugin published'))
  await nothingInstalled('sample')
})

test('a wrong password changes nothing', async () => {
  const file = await publish('sample', plugin('sample'))
  await expect(install(file, 'wrong')).rejects.toMatchObject(wrong('password'))
  await expect(install(file, '')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await nothingInstalled('sample')

  await install(file)
  for (const to of ['off', 'remove', 'on'] as const) await expect(change('sample', to, { password: 'wrong' })).rejects.toMatchObject(wrong('password'))
  expect(readState()).toEqual({ sample: on() })
  expect(isThere('sample', 'server/module.ts')).toBe(true)
})

test('only an administrator gets in', async () => {
  const file = await publish('sample', plugin('sample'))
  const { expectRights } = await t.everybody(await t.make.course())
  const others = { guest: 'login', stranger: 403, student: 403, otherStudent: 403, assistant: 403, teacher: 403, manager: 403 } as const
  const own = { data: false, confirm: '', password: testPassword }
  await expectRights((api) => api.addons.list(), { ...others, administrator: 'ok' })
  await expectRights((api) => api.addons.boot(), { ...others, administrator: 'ok' })
  await expectRights((api) => api.addons.consequences({ id: 'sample' }), { ...others, administrator: 'ok' })
  // The upload of the administrator, whoever sends it.
  const upload = await t.http(admin).upload('addon.zip', file)
  await expectRights((api) => api.addons.install({ file: upload, password: testPassword }), { ...others, administrator: 400 })
  for (const to of ['on', 'off', 'remove'] as const) await expectRights((api) => api.addons.change({ id: 'sample', to, ...own }), { ...others, administrator: 404 })
  await nothingInstalled('sample')
})

test('a file that is no add-on is refused in plain words', async () => {
  await expect(install(Buffer.from('hello'))).rejects.toMatchObject(refusal('This file cannot be opened as a zip file. Choose the zip you downloaded, without unpacking it.'))
  await expect(install(zip({ 'a.txt': 'hello' }, 'notes'))).rejects.toMatchObject(refusal('This is not a plugin or theme for Noodle'))
  await expect(api().install({ file: null, password: testPassword })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(api().install({ file: 'text', password: testPassword })).rejects.toMatchObject(wrong('file'))
  await expect(change('nothere', 'on')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(change('../evil', 'on')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

test('an update keeps the data, and an older version is refused', async () => {
  const old = await publish('sample', plugin('sample'))
  const recent = await publish('sample', plugin('sample', { version: '1.2.0', 'migrations/0002_more.sql': table('sample_more') }))
  await install(old)
  const activity = await t.make.activity({ type: 'sample' })
  await sql`insert into sample_items (activity_id) values (${activity.id})`.execute(t.db)

  expect(await install(recent)).toMatchObject({ message: 'Sample sample is now version 1.2.0.' })
  expect(readState()).toEqual({ sample: on('1.2.0') })
  expect((await sql`select 1 from sample_items`.execute(t.db)).rows).toHaveLength(1)
  expect(await hasTable(t.db, 'sample_more')).toBe(true)
  expect(leftovers()).toEqual([])
  expect((await events()).at(-1)).toEqual(['addon.updated', { id: 'sample', version: '1.2.0' }])

  await expect(install(old)).rejects.toMatchObject(refusal('the newer version 1.2.0 is already here'))
  expect(readState()).toEqual({ sample: on('1.2.0') })

  // The same version again repairs what somebody broke.
  rmSync(path.join(config.addonsFolder, 'sample/server/kind.ts'))
  expect((await api().list()).addons).toMatchObject([{ problem: 'Its files are not the published ones any more. Install the same version again.' }])
  await install(recent)
  expect((await api().list()).addons).toMatchObject([{ problem: null }])
})

test('an add-on for a newer Noodle is refused', async () => {
  for (const [id, files] of [
    ['sample', plugin('sample', { needs: '2.10.0' })],
    ['calm', theme('calm', { needs: '3.0.0' })],
  ] as const) {
    await expect(install(await publish(id, files))).rejects.toMatchObject(refusal('Update Noodle first'))
    await nothingInstalled(id)
  }
})

test('a migration that fails leaves nothing behind', async () => {
  const bad = { 'migrations/0002_more.sql': `${table('sample_more')} select 1 / 0;` }
  await expect(install(await publish('sample', plugin('sample', bad)))).rejects.toMatchObject(refusal('nothing was changed'))
  expect(await hasTable(t.db, 'sample_more')).toBe(false)
  await nothingInstalled('sample')

  // The same in an update: the old version stays as it was.
  await install(await publish('sample', plugin('sample', { version: '1.1.0' })))
  await expect(install(await publish('sample', plugin('sample', { version: '1.2.0', ...bad })))).rejects.toMatchObject(refusal('nothing was changed'))
  expect(readState()).toEqual({ sample: on('1.1.0') })
  expect(await hasTable(t.db, 'sample_more')).toBe(false)
  expect(await hasTable(t.db, 'sample_items')).toBe(true)
  expect(isThere('sample', 'migrations/0002_more.sql')).toBe(false)
  expect(leftovers()).toEqual([])
})

const module = (more: string) => `import { defineModule } from '../../../../server/core/module.ts'\nexport default defineModule({ name: 'sample', ${more} } as never)`
test.each<[string, Record<string, string | null>, string]>([
  ['throws', { 'server/module.ts': "throw new Error('no')" }, 'no'],
  ['is no TypeScript', { 'server/module.ts': 'export default { this is nothing' }, 'nothing was changed'],
  ['is no module', { 'server/module.ts': 'export default 5' }, 'has no module'],
  ['misses a file', { 'server/kind.ts': null }, 'nothing was changed'],
  ['stops the program', { 'server/module.ts': 'process.exit(0)' }, 'stopped before it was loaded'],
  [
    'takes a file of the program that is not for plugins',
    { 'server/kind.ts': "import '../../../../server/config.ts'\nexport const kind = {}" },
    'It may not import ../../../../server/config.ts.',
  ],
  ['leaves its folder', { 'server/kind.ts': "import '../../other/server/module.ts'\nexport const kind = {}" }, 'It may not import'],
  ['makes a table with another name', { 'migrations/0002_more.sql': table('sneaky') }, 'Wrong or missing: sneaky'],
  ['has another name', { 'server/module.ts': "export default { name: 'other' }" }, 'Wrong or missing: name other'],
  ['has a notice of the program', { 'server/module.ts': module("notices: [{ key: 'grade.released' }]") }, 'Wrong or missing: grade.released'],
  ['has a planned job of the program', { 'server/module.ts': module("jobs: [{ name: 'mail' }]") }, 'Wrong or missing: mail'],
  ['has a page of the program in a menu', { 'server/module.ts': module("menus: { person: [{ label: 'x', url: '/dashboard', order: 1 }] }") }, 'Wrong or missing: /dashboard'],
  ['holds up every page', { 'server/module.ts': module('nextStep: async () => null') }, 'Wrong or missing: nextStep'],
  [
    'speaks of a table that it does not make',
    { 'server/module.ts': module("contentTables: { sample_missing: ['activities', 'activity_id'] }") },
    'Wrong or missing: sample_missing',
  ],
])('a plugin that %s is not installed', async (_, files, why) => {
  const refused = install(await publish('sample', plugin('sample', files)))
  await expect(refused).rejects.toMatchObject(refusal('nothing was changed'))
  await expect(refused).rejects.toMatchObject(refusal(why))
  await nothingInstalled('sample')
  expect(await hasTable(t.db, 'sneaky')).toBe(false)
})

test('a plugin cannot have a name that the program uses', async () => {
  for (const id of ['quiz', 'quizzes', 'course', 'gradebook']) {
    await expect(install(await publish(id, plugin(id)))).rejects.toMatchObject(refusal(`Wrong or missing: ${id}`))
    expect(isThere(id)).toBe(false)
  }
})

test('only one person at a time can change something', async () => {
  const file = await publish('sample', plugin('sample'))
  const { rows } = await sql<{ name: string }>`select current_database() as name`.execute(t.db)
  const other = connect({ database: rows[0]?.name, max: 1 })
  try {
    await other.transaction().execute(async (trx) => {
      await sql`select pg_advisory_xact_lock(7466002)`.execute(trx)
      await expect(install(file)).rejects.toMatchObject(refusal('Somebody else is changing'))
    })
  } finally {
    await other.destroy()
  }
  await nothingInstalled('sample')
  await install(file)
  await change('sample', 'off')
})

test('turning off keeps the data and says what it does first', async () => {
  await installed()
  await t.make.activity({ type: 'sample' })
  await t.make.activity({ type: 'sample_more' })
  await t.make.activity({ type: 'samplex' }) // of another plugin
  expect(await api().consequences({ id: 'sample' })).toEqual({ activities: 2, backup: null })

  expect(await change('sample', 'off')).toMatchObject({ message: 'Sample sample is off.' })
  expect(readState()).toEqual({ sample: { ...on(), on: false } })
  expect(await hasTable(t.db, 'sample_items')).toBe(true)
  expect(await change('sample', 'on')).toMatchObject({ message: 'Sample sample is on.' })
  expect(readState()).toEqual({ sample: on() })
  expect((await events()).map(([name]) => name)).toEqual(['addon.installed', 'addon.turned_off', 'addon.turned_on'])
})

test('removing keeps the data unless the id is typed', async () => {
  const file = await installed()
  const [mine, others] = [await t.make.activity({ type: 'sample' }), await t.make.activity({ type: 'samplex' })]
  await sql`insert into sample_items (activity_id) values (${mine.id})`.execute(t.db)
  for (const type of ['sample', 'courses']) await t.make.dashboardBlock({ user_id: admin.id, type })
  const isDeleted = async ({ id }: { id: number }) => (await t.db.selectFrom('activities').select('deleted_at').where('id', '=', id).executeTakeFirstOrThrow()).deleted_at !== null

  await expect(change('sample', 'remove', { data: true })).rejects.toMatchObject(wrong('confirm'))
  await expect(change('sample', 'remove', { data: true, confirm: 'yes' })).rejects.toMatchObject(wrong('confirm'))
  expect(readState()).toEqual({ sample: on() })

  expect(await change('sample', 'remove')).toMatchObject({ message: 'Sample sample is removed.' })
  expect(readState()).toEqual({})
  expect(isThere('sample')).toBe(false)
  expect((await sql`select 1 from sample_items`.execute(t.db)).rows).toHaveLength(1)
  expect(await isDeleted(mine)).toBe(false)

  await install(file)
  await change('sample', 'remove', { data: true, confirm: 'sample' })
  expect(await hasTable(t.db, 'sample_items')).toBe(false)
  expect([await isDeleted(mine), await isDeleted(others)]).toEqual([true, false])
  expect((await t.db.selectFrom('dashboard_blocks').select('type').execute()).map((block) => block.type)).toEqual(['courses'])
  expect((await sql`select 1 from noodle_migrations where name like 'sample/%'`.execute(t.db)).rows).toEqual([])
  expect((await events()).at(-1)).toEqual(['addon.removed_with_data', { id: 'sample', version: '1.0.0' }])
  expect(await t.db.selectFrom('audit_events').select('data').where('name', '=', 'activity.deleted').execute()).toEqual([{ data: { title: mine.title } }])
  expect(leftovers()).toEqual([])
})

test('data that cannot be removed leaves everything as it was', async () => {
  await installed()
  const activity = await t.make.activity({ type: 'sample' })
  // Somebody made a table by hand that leads to one of the plugin.
  await sql`create table samplx (item_id bigint references sample_items (id))`.execute(t.db)

  await expect(change('sample', 'remove', { data: true, confirm: 'sample' })).rejects.toMatchObject(refusal('nothing was changed'))
  expect(readState()).toEqual({ sample: on() })
  expect(isThere('sample', 'server/module.ts')).toBe(true)
  expect(await hasTable(t.db, 'sample_items')).toBe(true)
  expect(await t.db.selectFrom('activities').select('deleted_at').where('id', '=', activity.id).executeTakeFirst()).toEqual({ deleted_at: null })
  await sql`drop table samplx`.execute(t.db)
})

test('a plugin unpacked by hand is checked when it is turned on', async () => {
  const files = plugin('sample')
  await publish('sample', files)
  place('sample', { ...files, 'server/extra.ts': '' })
  expect((await api().list()).addons).toMatchObject([{ id: 'sample', on: false, problem: null }])

  await expect(change('sample', 'on')).rejects.toMatchObject(refusal('not a plugin published'))
  expect(readState()).toEqual({})

  rmSync(path.join(config.addonsFolder, 'sample/server/extra.ts'))
  await change('sample', 'on')
  expect(readState()).toEqual({ sample: on() })
  expect(await hasTable(t.db, 'sample_items')).toBe(true)
})

test('a theme of anybody is installed, used and removed', async () => {
  const now = () => settings.get(systemContext(t.db), 'theme')
  expect(await install(zip({ ...theme('calm'), 'evil.ts': 'evil()' }, 'calm'))).toEqual({
    message: 'Look calm is installed. Choose "Use this theme" to give the site its look.',
    restarts: false,
  })
  expect(readdirSync(path.join(config.addonsFolder, 'calm'))).toEqual(['noodle.json'])
  expect(isThere('state.json')).toBe(false)
  expect(await now()).toBeNull()

  expect(await change('calm', 'on')).toEqual({ message: 'The site now uses Look calm.', restarts: false })
  expect(await now()).toBe('calm')
  expect((await api().list()).addons).toMatchObject([{ id: 'calm', kind: 'theme', on: true }])
  expect(await change('calm', 'off')).toMatchObject({ message: 'The site has the look of Noodle again.' })
  expect(await now()).toBeNull()
  await expect(change('calm', 'off')).rejects.toMatchObject(refusal('This plugin or theme is not on.'))

  await change('calm', 'on')
  await change('calm', 'remove')
  expect(await now()).toBeNull()
  expect(isThere('calm')).toBe(false)

  await expect(install(zip(theme('calm', { choices: { topbar: 'plain' } }), 'calm'))).rejects.toMatchObject(refusal('This theme cannot be used.'))
  expect(isThere('calm')).toBe(false)
})

test('a theme cannot take the place of a plugin, or the other way round', async () => {
  await installed()
  await expect(install(zip(theme('sample', { version: '9.0.0' }), 'sample'))).rejects.toMatchObject(refusal('A plugin with the name "sample" is already here. Remove it first.'))
  expect(isThere('sample', 'server/module.ts')).toBe(true)

  await install(zip(theme('calm'), 'calm'))
  await expect(install(await publish('calm', plugin('calm', { version: '9.0.0' })))).rejects.toMatchObject(
    refusal('A theme with the name "calm" is already here. Remove it first.'),
  )
})

test('the add-ons folder cannot be opened from the web', async () => {
  await installed()
  for (const file of ['state.json', 'sample/noodle.json', 'sample/server/kind.ts', 'sample/migrations/0001_tables.sql', '../addons/state.json']) {
    const { statusCode, body, headers } = await t.http(admin).get(`/addons/${file}`)
    // Every address that is no file gets the program itself, which then says that there is no such page.
    expect(statusCode === 404 || String(headers['content-type']).startsWith('text/html')).toBe(true)
    expect(body).not.toContain('Sample')
  }
})
