import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { ZipEntry } from 'node:zlib'
import { config } from '../../server/config.ts'
import { type FileRow, openArchive, writeZip } from '../../server/modules/backups/archive.ts'
import { restoreCourse } from '../../server/modules/backups/restore-course.ts'
import { writeCourse } from '../../server/modules/backups/write-course.ts'
import type { BackupOptions } from '../../shared/backups.ts'
import type { Kit } from '../kit/index.ts'

type User = Parameters<Kit['ctxOf']>[0]

const newFile = (): string => {
  const folder = path.join(config.storage, 'test')
  mkdirSync(folder, { recursive: true })
  return path.join(folder, `${randomUUID()}.zip`)
}

export async function pack(t: Kit, course: { id: number }, options: Partial<BackupOptions> = {}): Promise<string> {
  const file = newFile()
  await writeCourse(t.ctx, course.id, file, { people: true, files: true, grades: true, ...options })
  return file
}

export async function unpack(t: Kit, file: string, by: User, people = true) {
  const archive = await openArchive(file)
  try {
    const as = { title: 'Copy', code: randomUUID().slice(0, 8), category_id: (await t.make.category()).id }
    const { course, notes } = await restoreCourse(await t.ctxOf(by), archive, as, people)
    return { copy: course, notes }
  } finally {
    await archive.close()
  }
}

export async function rowsIn(file: string, table: string): Promise<FileRow[]> {
  const archive = await openArchive(file)
  const rows: FileRow[] = []
  for await (const some of archive.rows(table)) rows.push(...some)
  await archive.close()
  return rows
}

export const manifest = {
  format: 'noodle-course',
  version: 1,
  title: 'x',
  code: 'x',
  created_at: '2026-01-01T00:00:00Z',
  people: true,
  files: true,
  sections: 1,
  activities: 1,
}

/** A zip made by hand. */
export async function zipOf(files: Record<string, string>): Promise<string> {
  const file = newFile()
  async function* entries() {
    for (const [name, content] of Object.entries(files)) yield await ZipEntry.create(name, Buffer.from(content))
  }
  await writeZip(file, entries())
  return file
}

/** A backup made by hand. */
export const forge = (tables: Record<string, FileRow[]>, files: Record<string, string> = {}): Promise<string> =>
  zipOf({
    'manifest.json': JSON.stringify(manifest),
    ...Object.fromEntries(Object.entries(tables).map(([table, rows]) => [`data/${table}.jsonl`, rows.map((row) => `${JSON.stringify(row)}\n`).join('')])),
    ...files,
  })
