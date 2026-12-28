import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { BadAddon, isOlder, isPublished, openPackage, sumOf, unpack } from '../../server/modules/addons/package.ts'
import { type Files, place, plugin, publish, save, temp, theme, zip } from './samples.ts'

const open = (content: string | Buffer) => openPackage(save('a.zip', content))
const refused = (content: string | Buffer, why: string) => expect(open(content)).rejects.toThrow(why)
const sample = plugin('sample')
const notOurs = 'This is not a plugin or theme for Noodle'

test('a zip and its folder have the same sum, whatever the order', async () => {
  place('sample', sample)
  const folder = await openPackage(path.join(config.addonsFolder, 'sample'))
  const packed = await open(zip(Object.fromEntries(Object.entries(sample).reverse()), 'sample'))
  expect(sumOf(packed)).toBe(sumOf(folder))
  expect(packed.manifest.id).toBe('sample')
  expect([...packed.files.keys()].sort()).toEqual(Object.keys(sample).sort())

  // Worked out by hand, so that the published sums keep their meaning.
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')
  const lines = Object.entries(sample).map(([name, content]) => `${sha(content)}  ${name}\n`)
  expect(sumOf(packed)).toBe(sha(lines.sort().join('')))
})

test('folders named in the zip are fine', async () => {
  const packed = await open(zip({ ...Object.fromEntries(Object.entries(theme('calm')).map(([name, text]) => [`calm/${name}`, text])), 'calm/': '', 'calm/pictures/': '' }))
  expect(packed.manifest.name).toBe('Look calm')
})

test.each([
  '../evil.ts',
  'sample/../evil.ts',
  'sample/../../evil.ts',
  '/etc/evil.ts',
  'C:/evil.ts',
  'sample\\evil.ts',
  'sample/.env',
  'sample/server/.htaccess',
  'sample/a..ts',
  'sample/a./b.ts',
  'sample/a.',
  'sample/a b.ts',
  'sample/a\nb.ts',
  'sample/a:b.ts',
  'evil.ts',
  'Sample/a.ts',
  `sample/${'a'.repeat(150)}.ts`,
])('a name that could leave the folder is refused: %j', async (name) => {
  const files = Object.fromEntries(Object.entries(sample).map(([file, text]) => [`sample/${file}`, text]))
  await refused(zip({ ...files, [name]: 'x' }), 'does not belong in it')
})

test('a link is refused', async () => {
  const packed = zip(sample, 'sample')
  // What kind of file it is stands in the list at the end: 0o120777 is a link.
  packed.writeUInt32LE((0o120777 << 16) >>> 0, packed.indexOf(Buffer.from('PK\x01\x02', 'latin1')) + 38)
  await refused(packed, 'does not belong in it')
})

test('one folder, and not too much in it', async () => {
  await refused(zip({ ...prefixed('sample'), 'other/a.ts': '' }), 'more than one folder')
  await refused(zip(Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`a${i}.ts`, ''])), 'sample'), 'too large')
  await refused(zip({ 'a.ts': 'a'.repeat(11 * 1024 ** 2), 'b.ts': 'b'.repeat(11 * 1024 ** 2) }, 'sample'), 'too large')
})
const prefixed = (top: string): Files => Object.fromEntries(Object.entries(sample).map(([file, text]) => [`${top}/${file}`, text]))

test('a zip that lies about its size is refused', async () => {
  const size = 30 * 1024 ** 2
  const real = Buffer.alloc(4)
  real.writeUInt32LE(size)
  for (const lie of [1, 100]) {
    const packed = zip({ 'a.ts': 'a'.repeat(size) }, 'sample')
    // In front of the file, and in the list at the end.
    let places = 0
    for (let at = packed.indexOf(real); at >= 0; at = packed.indexOf(real, at + 4), places++) packed.writeUInt32LE(lie, at)
    expect(places).toBe(2)
    await expect(open(packed)).rejects.toBeInstanceOf(BadAddon)
  }
})

test('a file that is no zip or is damaged is refused', async () => {
  await refused('hello', 'cannot be opened as a zip')
  const good = zip({ 'noodle.json': JSON.stringify(Array.from({ length: 5000 }, (_, i) => i)) }, 'sample')
  await refused(Buffer.concat([good.subarray(0, 200), Buffer.alloc(50), good.subarray(250)]), 'damaged')
  await refused(good.subarray(0, -30), 'cannot be opened as a zip')
})

test('one changed byte gives another sum', async () => {
  expect(await isPublished(await open(await publish('sample', sample)))).toBe(true)
  const { 'README.md': _, ...withoutReadme } = sample
  for (const changed of [
    { ...sample, 'server/kind.ts': `${sample['server/kind.ts']} ` },
    { ...sample, 'server/extra.ts': '' },
    withoutReadme,
    { ...sample, 'LICENCE.txt': 'MIT', 'LICENSE.txt': 'mit' },
  ]) {
    expect(await isPublished(await open(zip(changed, 'sample')))).toBe(false)
  }
})

test.each<[string, object, string?]>([
  ['another kind', { kind: 'language' }],
  ['kind as a list', { kind: ['plugin'] }],
  ['a theme without colours', { kind: 'theme' }],
  ['a plugin with colours', { theme: {} }],
  ['an id of another folder', { id: 'other' }],
  ['an id with digits', { id: 'sample2' }],
  ['a version of two numbers', { version: '1.0' }],
  ['a version with a word', { version: '1.0.0-beta' }],
  ['a version with a line break', { version: '1.0.0\n' }],
  ['needs nothing', { needs: '' }],
  ['a field too many', { homepage: 'https://example.com' }],
  ['no licence', {}, 'licence'],
  ['a long name', { name: 'a'.repeat(61) }],
  ['html in the name', { name: '<b>Sample</b>' }],
])('a wrong noodle.json is refused: %s', async (_, change, left = '') => {
  const about = { ...JSON.parse(sample['noodle.json'] ?? ''), ...change }
  delete about[left]
  await refused(zip({ ...sample, 'noodle.json': JSON.stringify(about) }, 'sample'), notOurs)
})

test('a plugin without its module and a zip without noodle.json are refused', async () => {
  await refused(zip(plugin('sample', { 'server/module.ts': null }), 'sample'), notOurs)
  await refused(zip(plugin('sample', { 'noodle.json': null }), 'sample'), notOurs)
  await refused(Buffer.concat([Buffer.from('PK\x05\x06', 'latin1'), Buffer.alloc(18)]), notOurs)
})

test('of a theme only noodle.json is kept, of a plugin everything', async () => {
  await unpack(await open(zip({ ...theme('calm'), 'evil.ts': 'evil()' }, 'calm')), path.join(temp, 'out/calm'))
  expect(readdirSync(path.join(temp, 'out/calm'))).toEqual(['noodle.json'])
  await unpack(await open(zip(sample, 'sample')), path.join(temp, 'out/sample'))
  expect(readFileSync(path.join(temp, 'out/sample/server/kind.ts'), 'utf8')).toBe(sample['server/kind.ts'])
})

test('which version is older', () => {
  expect(isOlder('1.9.0', '1.10.0')).toBe(true)
  expect(isOlder('1.10.0', '1.9.0')).toBe(false)
  expect(isOlder('2.0.0', '2.0.0')).toBe(false)
  expect(isOlder('2.0.0-dev', '2.0.0')).toBe(false)
  expect(isOlder('2.0.0-dev', '2.0.1')).toBe(true)
})
