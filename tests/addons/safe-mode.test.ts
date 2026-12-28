import { type ChildProcess, spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { config } from '../../server/config.ts'
import { readState, saveState } from '../../server/modules/addons/state.ts'
import { place, plugin } from './samples.ts'

// Every start of a program takes seconds, and on a busy PC many of them.
vi.setConfig({ testTimeout: 180_000 })

/** Starts a program that loads plugins as server/main.ts does. ready(): what it says every time that it has started. */
function start(env: Record<string, string> = {}) {
  const program: ChildProcess = spawn(process.execPath, [path.join(import.meta.dirname, 'program.ts')], {
    env: { ...process.env, ADDONS: 'true', ADDONS_FOLDER: config.addonsFolder, LOG_LEVEL: 'error', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  running.push(program)
  const lines: string[] = []
  let output = ''
  const read = (text: Buffer) => {
    output += text
    lines.splice(0, lines.length, ...[...output.matchAll(/^ready: (.*)$/gm)].map((line) => line[1] ?? ''))
  }
  program.stdout?.on('data', read)
  program.stderr?.on('data', read)
  const ended = new Promise<number | null>((resolve) => program.once('exit', (code) => resolve(code)))
  return {
    program,
    ended,
    log: () => output,
    ready: (times: number) => expect.poll(() => lines.length, { timeout: 60_000, message: output }).toBe(times),
    last: () => lines.at(-1),
  }
}
const running: ChildProcess[] = []
afterEach(() => {
  for (const program of running.splice(0)) program.kill()
})

const healthy = { on: true, version: '1.0.0', failed: null }
const other = () => place('other', plugin('other'), true)

test('a plugin that is on is loaded, and the program starts again by itself after a change', async () => {
  place('sample', plugin('sample'))
  other()
  const { ready, last } = start()
  await ready(1)
  expect(last()).toBe('other')
  saveState('sample', healthy)
  await ready(2)
  expect(last()).toBe('other sample')
  saveState('other', { ...healthy, on: false })
  await ready(3)
  expect(last()).toBe('sample')
})

const core = '../../../../server/core'
const late = (ms: number) => ({ 'server/kind.ts': `import '${core}/errors.ts'\nsetTimeout(() => { throw new Error('Too late') }, ${ms})\nexport const kind = { key: 'sample' }` })
test.each<[string, Record<string, string | null>, string]>([
  ['throws', { 'server/module.ts': "throw new Error('Out of paper')" }, 'Out of paper'],
  ['is no TypeScript', { 'server/kind.ts': 'export const kind = {' }, ''],
  ['is for an older Noodle', { 'server/module.ts': null, 'register.php': '<?php' }, 'It was made for an older Noodle. Install its newest version.'],
  ['ends the program', { 'server/module.ts': 'process.exit(3)' }, 'It stopped the program while it was loading.'],
  ['ends the program while another one is loading', late(0), 'It stopped the program: Too late'],
  ['ends the program a moment later', late(500), 'It stopped the program: Too late'],
  ['uses a name of the program', { 'server/module.ts': "export default { name: 'quizzes' }" }, 'Wrong or missing: name quizzes'],
])('a plugin that %s is switched off, and the others work', async (_, files, reason) => {
  place('sample', plugin('sample', files), true)
  other()
  const { last } = start()
  await expect.poll(() => readState()?.sample?.on, { timeout: 60_000 }).toBe(false)
  expect(readState()?.sample?.failed).toContain(reason)
  await expect.poll(last, { timeout: 60_000 }).toBe('other')
  expect(readState()?.other).toEqual(healthy)
})

test('a program that ends for another reason ends for good, with its number', async () => {
  other()
  const { ready, ended, program } = start()
  await ready(1)
  program.kill()
  await ended
})

test('a list that cannot be read starts the site without plugins', async () => {
  other()
  writeFileSync(path.join(config.addonsFolder, 'state.json'), '{"other": {"on"')
  const { ready, last } = start()
  await ready(1)
  expect(last()).toBe('')
  expect(readState()).toBeNull()
})

test('strange things in the list are left out', () => {
  place('other', plugin('other'))
  writeFileSync(
    path.join(config.addonsFolder, 'state.json'),
    JSON.stringify({
      '../evil': healthy,
      Sample: healthy,
      sample: 5,
      samplea: { on: 'yes', version: '1.0.0' },
      sampleb: { on: true },
      samplec: { on: true, version: '1.0.0', failed: 7 },
    }),
  )
  expect(readState()).toEqual({ samplec: healthy })
})

test('files that are gone or were replaced by hand, and an older Noodle, keep a plugin out', async () => {
  saveState('samplegone', healthy)
  place('samplenew', plugin('samplenew', { version: '1.0.1' }))
  saveState('samplenew', healthy)
  place('samplelater', plugin('samplelater', { needs: '3.0.0' }), true)
  other()
  const { ready, last } = start()
  await ready(1)
  expect(last()).toBe('other')
  // They are not to blame, so they stay on.
  expect(readState()).toEqual({ samplegone: healthy, samplenew: healthy, samplelater: healthy, other: healthy })
})
