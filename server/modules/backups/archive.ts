import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { createZipArchive, type ZipEntry, ZipFile } from 'node:zlib'
import { z } from 'zod'

/** The zip of a course: manifest.json, data/{table}.jsonl with one row on each line, and files/{old number of the file}. The same as in Noodle 1. */

/** The file cannot be used. The message is for the person who chose it. */
export class BadBackup extends Error {}
export const notABackup = 'This is not a Noodle course backup.'
export const damaged = 'This file is damaged: some of it cannot be read.'
const tooMuch = 'This file holds too much to restore.'

const mostEntries = 50_000
const mostBytes = 4 * 1024 ** 3
/** Of one table, because that is in memory while it is read. */
const mostOfTable = 512 * 1024 ** 2
const longestLine = 16 * 1024 ** 2

const manifestSchema = z.object({
  format: z.literal('noodle-course'),
  version: z.number().int(),
  title: z.string().min(1).max(200),
  code: z.string().min(1).max(50),
  created_at: z.iso.datetime({ precision: 0 }),
  people: z.boolean(),
  files: z.boolean(),
  /** Not in files from before the choice existed. */
  grades: z.boolean().optional(),
  sections: z.number().int().min(0),
  activities: z.number().int().min(0),
})
export type Manifest = z.infer<typeof manifestSchema>
export type FileRow = Record<string, unknown>

export type Archive = {
  manifest: Manifest
  /** The rows of a table, some at a time. None when the file does not have the table. */
  rows(table: string): AsyncGenerator<FileRow[]>
  /** The content of one file. Null when it is not there, or larger than this. */
  file(id: number, most: number): Promise<Buffer | null>
  close(): Promise<void>
}

/** Reads a file that anybody may have made or changed. Nothing in it is unpacked under its own name. Close it afterwards. */
export async function openArchive(path: string): Promise<Archive> {
  const zip = await ZipFile.open(path).catch((cause) => {
    throw new BadBackup(notABackup, { cause })
  })
  // The other way to read, piece by piece, ends the whole program when a file is damaged (Node 26.13). This one gives no more than the size that was declared.
  const read = async (name: string, maxSize: number) => {
    const entry = await zip.get(name)
    return entry.content({ maxSize }).catch((cause) => {
      throw new BadBackup(cause.code === 'ERR_ZIP_ENTRY_TOO_LARGE' ? tooMuch : damaged, { cause })
    })
  }

  try {
    if (zip.size > mostEntries) throw new BadBackup(tooMuch)
    let bytes = 0
    for (const [name, entry] of zip.entriesSync()) {
      if (!/^(manifest\.json|data\/[a-z_]{1,64}\.jsonl|files\/\d{1,15})$/.test(name)) throw new BadBackup(notABackup)
      bytes += entry.size
    }
    if (bytes > mostBytes) throw new BadBackup(tooMuch)
    return {
      manifest: readManifest(zip.has('manifest.json') ? await read('manifest.json', 64 * 1024) : null),
      async *rows(table) {
        const name = `data/${table}.jsonl`
        if (zip.has(name)) yield* rowsIn(await read(name, mostOfTable))
      },
      async file(id, most) {
        const name = `files/${id}`
        return zip.has(name) && (await zip.get(name)).size <= most ? read(name, most) : null
      },
      close: () => zip.close(),
    }
  } catch (error) {
    await zip.close()
    throw error
  }
}

function readManifest(content: Buffer | null): Manifest {
  const checked = manifestSchema.safeParse(content && json(content.toString()))
  if (!checked.success) throw new BadBackup(notABackup)
  if (checked.data.version !== 1) throw new BadBackup('This backup was made by another version of Noodle and cannot be read here.')
  return checked.data
}

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function* rowsIn(content: Buffer): Generator<FileRow[]> {
  let [some, bytes]: [FileRow[], number] = [[], 0]
  for (let at = 0; at < content.length; ) {
    const found = content.indexOf(10, at)
    const end = found === -1 ? content.length : found
    if (end - at > longestLine) throw new BadBackup(tooMuch)
    const row = json(content.toString('utf8', at, end))
    if (typeof row !== 'object' || row === null || Array.isArray(row)) throw new BadBackup(damaged)
    some.push(row as FileRow)
    bytes += end - at
    if (some.length === 500 || bytes > 8 * 1024 ** 2) {
      yield some
      ;[some, bytes] = [[], 0]
    }
    at = end + 1
  }
  if (some.length > 0) yield some
}

// ---- Writing

/** Writes a zip of any size and waits until it is on the disk. When it fails, what is there is not whole: delete it. */
export const writeZip = (path: string, parts: AsyncIterable<ZipEntry>): Promise<void> => pipeline(createZipArchive(parts), createWriteStream(path, { flags: 'wx', flush: true }))
