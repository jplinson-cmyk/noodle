import { readdirSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { config, root } from '../../server/config.ts'
import { settings } from '../../server/core/settings.ts'
import { openPackage } from '../../server/modules/addons/package.ts'
import { checkTheme, currentTheme } from '../../server/modules/addons/theme.ts'
import { type Kit, makeKit } from '../kit/index.ts'
import { place, theme } from './samples.ts'

let t: Kit
beforeEach(async () => {
  t = await makeKit()
})

const ours = path.join(root, 'extras/themes')
const names = readdirSync(ours, { withFileTypes: true }).flatMap((one) => (one.isDirectory() ? [one.name] : []))
const themeOf = (files: Record<string, string>) => JSON.parse(files['noodle.json'] ?? '').theme
const use = (id: unknown) => settings.change(t.ctx, { theme: id as string })
/** As the first question of every page gets it. */
const onPage = async () => (await t.as(null).core.start()).site.theme

test.each(names)('our theme %s can be used', async (id) => {
  const addon = await openPackage(path.join(ours, id))
  expect([...addon.files.keys()].sort()).toEqual(['LICENSE.txt', 'README.md', 'noodle.json'])
  config.addonsFolder = ours
  try {
    await use(id)
    const { light, dark } = addon.manifest.kind === 'theme' ? checkTheme(addon.manifest.theme) : {}
    expect(await onPage()).toMatchObject({ light: { accent: light?.accent, paper: light?.paper }, dark: { accent: dark?.accent, paper: dark?.paper } })
  } finally {
    config.addonsFolder = path.join(process.env.STORAGE_FOLDER ?? '', 'none')
  }
})

test('our ten themes all have colours of their own', async () => {
  const all = await Promise.all(names.map(async (id) => (await openPackage(path.join(ours, id))).manifest))
  const colours = all.flatMap((about) => (about.kind === 'theme' ? [checkTheme(about.theme).light] : []))
  expect(colours).toHaveLength(10)
  expect(new Set(colours.map((light) => light.accent)).size).toBe(10)
  expect(new Set(colours.map((light) => light.paper)).size).toBe(10)
})

test.each<[string, string[], unknown, string]>([
  ['a colour is missing', ['light', 'ink'], undefined, 'Its colour "ink" for light mode'],
  ['a colour is a name', ['light', 'ink'], 'red', 'Its colour "ink" for light mode'],
  ['a short colour', ['dark', 'line'], '#fff', 'Its colour "line" for dark mode'],
  ['capital letters', ['dark', 'line'], '#ABCDEF', 'Its colour "line" for dark mode'],
  ['css behind a colour', ['light', 'accent'], '#1761a8;}body{display:none', 'Its colour "accent" for light mode'],
  ['a line break behind a colour', ['light', 'accent'], '#1761a8\n', 'Its colour "accent" for light mode'],
  ['a list for a colour', ['light', 'accent'], ['#1761a8'], 'Its colour "accent" for light mode'],
  ['text for a mode', ['dark'], '#1761a8', 'Its colour "accent" for dark mode'],
  ['nothing for a mode', ['dark'], null, 'Its colour "accent" for dark mode'],
  ['an unknown choice', ['choices', 'topbar'], 'sticky', 'Its choice "topbar" must be one of these: plain, line, accent.'],
  ['a choice is missing', ['choices', 'login'], undefined, 'Its choice "login"'],
  ['a colour too many', ['light', 'shadow'], '#000000', 'It holds something that is not'],
  ['a choice too many', ['choices', 'css'], 'body{}', 'It holds something that is not'],
  ['a part too many', ['css'], 'body{display:none}', 'It holds something that is not'],
  [
    'links nobody can read',
    ['light', 'link'],
    '#8cc0f0',
    'In light mode the text colour "link" is hard to read on "paper": its contrast is 1.82 and must be at least 4.5.',
  ],
  ['buttons nobody can read', ['dark', 'accent'], '#8cc0f0', 'In dark mode the text colour "white" is hard to read on "accent"'],
  ['errors nobody can read', ['light', 'sunk'], '#eaecef', 'In light mode the text colour "error" is hard to read on "sunk"'],
])('a theme that is not right is refused with the reason: %s', (_, at, value, reason) => {
  const given = themeOf(theme('calm'))
  expect(checkTheme(given)).toEqual(given)
  const last = at.at(-1) ?? ''
  const part = at.length > 1 ? given[at[0] ?? ''] : given
  if (value === undefined) delete part[last]
  else part[last] = value
  expect(() => checkTheme(given)).toThrow(reason)
})

test('the chosen theme is in the first answer of every page', async () => {
  config.addonsFolder = path.join(config.storage, 'addons')
  place('calm', theme('calm'))
  expect(await onPage()).toBeNull()
  await use('calm')
  expect(await onPage()).toMatchObject({ light: { accent: '#1761a8', 'accent-hover': '#124e86' }, dark: { surface: '#1f252b' }, choices: { topbar: 'plain' } })

  config.addons = false
  expect(await onPage()).toBeNull()
  config.addons = true
})

test('a page never breaks on a theme, and nothing but colours comes from its file', async () => {
  config.addonsFolder = path.join(config.storage, 'addons')
  const bad = ['</style><script>alert(1)</script>', '#1761a8}body{display:none}']
  place('calm', theme('calm', { light: { ...themeOf(theme('calm')).light, paper: bad[0] } }))
  place('broken', { 'noodle.json': '{"id":"broken",' })
  place('plain', { 'noodle.json': '"theme"' })
  place('safe', theme('safe'))
  for (const value of ['calm', 'broken', 'plain', 'nothere', '..', '../addons/safe', 'Safe', 'safe\n', ...bad, 5, ['safe']]) {
    await use(value)
    expect(await currentTheme(t.ctx)).toBeNull()
    expect(await onPage()).toBeNull()
  }
  await use('safe')
  expect(await onPage()).not.toBeNull()
})
