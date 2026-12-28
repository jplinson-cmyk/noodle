import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { crc32, inflateRawSync } from 'node:zlib'
import { z } from 'zod'

/** Why a plugin or theme cannot be used, in words for an administrator. */
export class BadAddon extends Error {}

const mostZip = 5 * 1024 ** 2
const mostFiles = 300
const mostBytes = 20 * 1024 ** 2

const tooMuch = () => new BadAddon('This file is too large to be a plugin or theme for Noodle. Choose a zip whose name starts with plugin- or theme-.')
const notOurs = () =>
  new BadAddon('This is not a plugin or theme for Noodle: its file noodle.json is missing or not right. Choose a zip whose name starts with plugin- or theme-.')
const damaged = () => new BadAddon('This file is damaged: some of it cannot be read. Download it again.')

export const isId = (name: string): boolean => /^[a-z]{3,20}$/.test(name)

const text = (most: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(most)
    .regex(/^[^<>\x00-\x1f\x7f]*$/)
const version = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/)
const about = { id: z.string().refine(isId), name: text(60), version, needs: version, description: text(300), author: text(100), licence: text(60) }
/** Every field has to be there, and no other. */
const manifest = z.discriminatedUnion('kind', [
  z.strictObject({ ...about, kind: z.literal('plugin') }),
  z.strictObject({ ...about, kind: z.literal('theme'), theme: z.record(z.string(), z.unknown()) }),
])
export type Manifest = z.infer<typeof manifest>

/** Reads noodle.json. */
export function readManifest(json: string): Manifest {
  try {
    return manifest.parse(JSON.parse(json))
  } catch {
    throw notOurs()
  }
}

/** 1.10.0 is newer than 1.9.0. What stands behind a dash, as in 2.0.0-dev, does not count. */
export function isOlder(one: string, other: string): boolean {
  const [a, b] = [one, other].map((text) => (text.split('-')[0] ?? '').split('.').map(Number)) as [number[], number[]]
  const at = a.findIndex((part, i) => part !== b[i])
  return at >= 0 && (a[at] ?? 0) < (b[at] ?? 0)
}

/** The list of sums that dev/addons.ts writes: { checklist: { '2.0.0': '4f1c...' } } */
export const official = { file: path.join(import.meta.dirname, 'official.json') }

/** A plugin or theme, read from a zip or a folder that anybody may have made or changed. Nothing in it runs here. */
export type Package = {
  manifest: Manifest
  /** What is in every file, by its path inside the folder. */
  files: Map<string, Buffer>
}

/** One folder and what is in it. A name that ends in / is a folder of its own. */
const rightName = /^[a-z]{3,20}\/([A-Za-z0-9_][A-Za-z0-9_.-]*\/)*([A-Za-z0-9_][A-Za-z0-9_.-]*)?$/
const isRight = (name: string) => name.length <= 150 && rightName.test(name) && !/\.\.|\.(\/|$)/.test(name)

type Entry = {
  name: string
  /** Gives the content, or throws when it is more than `most`: sizes are counted while reading, because the ones in the file may be lies. Null for a link, or anything else that is no file. */
  read: ((most: number) => Buffer | Promise<Buffer>) | null
}

export async function openPackage(from: string): Promise<Package> {
  const files = new Map<string, Buffer>()
  let left = mostBytes
  let id: string | undefined

  const isFolder = (await stat(from)).isDirectory()
  for (const { name, read } of isFolder ? await inFolder(from) : inZip(await zipAt(from))) {
    if (!read || !isRight(name)) throw new BadAddon(`This add-on cannot be used. It holds something that does not belong in it: ${name.slice(0, 80)}`)
    const top = name.slice(0, name.indexOf('/'))
    const file = name.slice(top.length + 1)
    id ??= top
    if (top !== id) throw new BadAddon('This zip holds more than one folder. A plugin or theme for Noodle has exactly one.')
    if (file === '' || file.endsWith('/')) continue
    const content = await read(left)
    left -= content.length
    files.set(file, content)
    if (left < 0 || files.size > mostFiles) throw tooMuch()
  }

  const manifest = readManifest(files.get('noodle.json')?.toString() ?? '')
  if (manifest.id !== id || (manifest.kind === 'plugin' && !files.has('server/module.ts'))) throw notOurs()
  return { manifest, files }
}

/** One number for all files together. It changes with every byte. */
export function sumOf({ files }: Pick<Package, 'files'>): string {
  const sha = (content: string | Buffer) => createHash('sha256').update(content).digest('hex')
  return sha(
    [...files]
      .map(([name, content]) => `${sha(content)}  ${name}\n`)
      .sort()
      .join(''),
  )
}

/** Whether these are exactly the files of a plugin that was published with Noodle. */
export async function isPublished(addon: Package): Promise<boolean> {
  const list = JSON.parse(await readFile(official.file, 'utf8')) as Record<string, Record<string, string>>
  return list[addon.manifest.id]?.[addon.manifest.version] === sumOf(addon)
}

/** Of a theme only noodle.json is kept, because nothing else in it is ever read. */
export async function unpack({ manifest, files }: Package, folder: string): Promise<void> {
  for (const [name, content] of files) {
    if (manifest.kind === 'theme' && name !== 'noodle.json') continue
    await mkdir(path.dirname(path.join(folder, name)), { recursive: true })
    await writeFile(path.join(folder, name), content)
  }
}

async function inFolder(folder: string): Promise<Entry[]> {
  const all = await readdir(folder, { recursive: true, withFileTypes: true })
  return all
    .filter((one) => !one.isDirectory())
    .map((one) => {
      const file = path.join(one.parentPath, one.name)
      const read = async (most: number) => {
        if ((await stat(file)).size > most) throw tooMuch()
        return readFile(file)
      }
      return { name: `${path.basename(folder)}/${path.relative(folder, file).replaceAll('\\', '/')}`, read: one.isFile() ? read : null }
    })
}

async function zipAt(file: string): Promise<Buffer> {
  if ((await stat(file)).size > mostZip) throw tooMuch()
  return readFile(file)
}

/** The table at the end of a zip. fflate reads zips too, but does not say which of them are links. */
function* inZip(zip: Buffer): Generator<Entry> {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'))
  if (end < 0 || end + 22 > zip.length) throw new BadAddon('This file cannot be opened as a zip file. Choose the zip you downloaded, without unpacking it.')
  const count = zip.readUInt16LE(end + 10)
  if (count > mostFiles) throw tooMuch()

  let at = zip.readUInt32LE(end + 16)
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) throw damaged()
    const field = { flags: zip.readUInt16LE(at + 8), method: zip.readUInt16LE(at + 10), crc: zip.readUInt32LE(at + 16), size: zip.readUInt32LE(at + 20) }
    const start = zip.readUInt32LE(at + 42)
    const nameEnd = at + 46 + zip.readUInt16LE(at + 28)
    const name = zip.toString('utf8', at + 46, nameEnd)
    // Zips made on Linux and macOS say here what kind of file it was: 4 is a folder, 8 a file, 0 not said.
    const isFile = [0, 4, 8].includes(zip.readUInt32LE(at + 38) >>> 28)
    yield { name, read: isFile ? (most) => contentAt(zip, start, field, most) : null }
    at = nameEnd + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
}

function contentAt(zip: Buffer, start: number, { flags, method, crc, size }: { flags: number; method: number; crc: number; size: number }, most: number): Buffer {
  // 1: with a password.
  if (start + 30 > zip.length || zip.readUInt32LE(start) !== 0x04034b50 || flags & 1) throw damaged()
  const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28)
  const packed = zip.subarray(from, from + size)
  let content: Buffer
  try {
    if (method === 0) content = packed
    else if (method === 8) content = inflateRawSync(packed, { maxOutputLength: most + 1 })
    else throw damaged()
  } catch (error) {
    throw (error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' ? tooMuch() : damaged()
  }
  if (crc32(content) !== crc) throw damaged()
  return content
}
