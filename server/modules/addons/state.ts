import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { config } from '../../config.ts'
import { log } from '../../core/log.ts'
import { isId } from './package.ts'

/** Which plugins are on: addons/state.json. A file and not a table, so that a plugin can be switched off before anything else works. */
const entry = z.object({
  on: z.boolean(),
  version: z.string(),
  /** Why it was switched off. */
  failed: z.string().nullable().catch(null),
})
export type Entry = z.infer<typeof entry>

export const folderOf = (id: string): string => path.join(config.addonsFolder, id)
const file = () => path.join(config.addonsFolder, 'state.json')

/** Windows refuses for a moment while another program reads or saves the file. Waits without giving way, because a program that is about to stop has no other chance. */
function again<Result>(times: number, ms: number, work: () => Result): Result {
  for (let left = times; ; left--) {
    try {
      return work()
    } catch (error) {
      if (left <= 1 || (error as { code?: string }).code === 'ENOENT') throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
    }
  }
}

/** The file as it is. Another text means that a plugin was changed, so the program starts again. Null: there is none. */
export function stateText(): string | null {
  try {
    return again(3, 20, () => readFileSync(file(), 'utf8'))
  } catch (error) {
    return (error as { code?: string }).code === 'ENOENT' ? null : ''
  }
}

/** The plugins by id. Null when the list cannot be read: then all of them are off. What does not belong in it is left out. */
export function readState(): Record<string, Entry> | null {
  const text = stateText()
  if (text === null) return {}
  try {
    const all = z.record(z.string(), z.unknown()).parse(JSON.parse(text))
    return Object.fromEntries(
      Object.entries(all).flatMap(([id, value]) => {
        const read = entry.safeParse(value)
        return isId(id) && read.success ? [[id, read.data]] : []
      }),
    )
  } catch {
    return null
  }
}

/** Null takes it off the list. A list that cannot be read starts again: the plugins on it are off then, and their files and data are still there. */
export function saveState(id: string, plugin: Entry | null): void {
  const { [id]: _, ...others } = readState() ?? {}
  const part = `${file()}.${randomBytes(4).toString('hex')}`
  mkdirSync(config.addonsFolder, { recursive: true })
  try {
    writeFileSync(part, JSON.stringify(plugin ? { ...others, [id]: plugin } : others, null, 2))
    again(10, 50, () => renameSync(part, file()))
  } finally {
    rmSync(part, { force: true })
  }
}

/** Switches a plugin off that broke, so it never takes the site down. A log or a folder that cannot be written is no reason to stop either. */
export function switchOff(id: string, reason: string, error?: unknown): void {
  log.error(`The plugin ${id} was switched off: ${reason}`, { error })
  try {
    const plugin = readState()?.[id]
    if (plugin) saveState(id, { ...plugin, on: false, failed: reason.slice(0, 300) })
  } catch (error) {
    log.error('The list of plugins could not be saved.', { error })
  }
}
