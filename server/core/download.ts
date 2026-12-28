import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { PassThrough, type Readable } from 'node:stream'
import type { FastifyReply } from 'fastify'
import { strToU8, Zip, ZipDeflate, ZipPassThrough, zipSync } from 'fflate'
import { audit, type Kind } from './audit.ts'
import type { PersonContext } from './context.ts'
import { cell as csvCell, line } from './csv.ts'
import { missing } from './errors.ts'
import { cleanName, disposition, onDisk } from './files.ts'
import { limit } from './limits.ts'
import { log } from './log.ts'
import { escapeHtml, slug } from './text.ts'

export const formats = { csv: 'Comma separated values (.csv)', xlsx: 'Microsoft Excel (.xlsx)', html: 'HTML table', json: 'JSON' }
export type Format = keyof typeof formats
export type Cell = string | number | null | undefined

/** Every file with data of people starts here: it counts for the limit, and it is in the log. The name must end in ".downloaded". */
export async function startDownload(
  ctx: PersonContext,
  event: `${string}.downloaded`,
  about: { subject?: [Kind, number]; courseId?: number; data?: Record<string, unknown> } = {},
): Promise<void> {
  limitDownloads(ctx)
  await audit(ctx, event, about)
}

/** For a download with nothing about other people in it, such as the files of a folder. */
export const limitDownloads = (ctx: PersonContext): void => limit(`download|${ctx.user.id}`, 30, 60)

const attachment = (reply: FastifyReply, name: string, type: string) =>
  reply.type(type).header('Content-Disposition', disposition(name)).header('Cache-Control', 'private, no-store')

/** A table as a file. Every cell is text or a number, never a formula. The name becomes the name of the file. The separator is for csv only. */
export function sendTable(reply: FastifyReply, format: string, name: string, head: string[], rows: Cell[][], separator = ','): FastifyReply {
  if (!Object.hasOwn(formats, format)) missing()
  const { type, write } = writers[format as Format]
  // Excel never splits a .csv at tabs. For a .txt it asks.
  const isTab = separator === '\t'
  return attachment(reply, `${slug(name) || 'table'}.${isTab ? 'txt' : format}`, isTab ? 'text/plain; charset=utf-8' : type).send(write(name, head, rows, separator))
}

// shortcut: the whole table is in memory; write row by row when a site exports hundreds of thousands of them.
const writers: Record<Format, { type: string; write: (name: string, head: string[], rows: Cell[][], separator: string) => string | Buffer }> = {
  // Excel reads the file as UTF-8 only with this mark at the start.
  csv: {
    type: 'text/csv; charset=utf-8',
    write: (_, head, rows, separator) => `\ufeff${[head, ...rows].map((row) => `${line(row.map(safeCell(separator)), separator)}\n`).join('')}`,
  },
  xlsx: { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', write: (_, head, rows) => workbook([head, ...rows]) },
  html: { type: 'text/html; charset=utf-8', write: htmlTable },
  json: {
    type: 'application/json; charset=utf-8',
    write: (_, head, rows) =>
      JSON.stringify(
        rows.map((row) => Object.fromEntries(head.map((name, i) => [name, row[i] ?? null]))),
        null,
        2,
      ),
  },
}

/** A dash alone is no formula, except in the first cell: a reader that splits at semicolons joins it with the cells after it. */
const safeCell =
  (separator: string) =>
  (value: Cell, column: number): string => {
    const text = String(value ?? '')
    return column === 0 || (typeof value === 'string' && value !== '-') ? csvCell(text, separator) : text
  }

function htmlTable(name: string, head: string[], rows: Cell[][]): string {
  const draw = (row: Cell[], tag: string) => `<tr>${row.map((value) => `<${tag}>${escapeHtml(String(value ?? ''))}</${tag}>`).join('')}</tr>`
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(name)}</title></head><body><table border="1">${draw(head, 'th')}${rows.map((row) => draw(row, 'td')).join('')}</table></body></html>`
}

/** The smallest workbook that Excel opens: one sheet, text cells written in place. */
function workbook(rows: Cell[][]): Buffer {
  // XML takes no other signs than these.
  const clean = (text: string) => escapeHtml(text.toWellFormed().replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, ''))
  const draw = (value: Cell) =>
    typeof value === 'number' && Number.isFinite(value) ? `<c><v>${value}</v></c>` : `<c t="inlineStr"><is><t xml:space="preserve">${clean(String(value ?? ''))}</t></is></c>`
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const relation = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const inPackage = 'http://schemas.openxmlformats.org/package/2006'
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const parts = {
    '[Content_Types].xml': `<Types xmlns="${inPackage}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${inPackage}/relationships"><Relationship Id="rId1" Type="${relation}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${main}" xmlns:r="${relation}"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${inPackage}/relationships"><Relationship Id="rId1" Type="${relation}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${main}"><sheetData>${rows.map((row) => `<row>${row.map(draw).join('')}</row>`).join('')}</sheetData></worksheet>`,
  }
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(parts).map(([name, content]) => [name, strToU8(xml + content)]))))
}

/** content: written now. path: a file of the storage; one that is gone is left out. */
export type ZipEntry = { name: string } & ({ content: string } | { path: string })

/** A ZIP that is written while it is sent, so its size does not matter. Folders are part of the names: 'Essays/one.docx'. */
export async function sendZip(reply: FastifyReply, name: string, entries: ZipEntry[]): Promise<FastifyReply> {
  const present: ZipEntry[] = []
  for (const entry of entries) if ('content' in entry || (await stat(onDisk(entry.path)).catch(() => null))) present.push(entry)
  if (present.length === 0) missing()
  return attachment(reply, `${slug(name) || 'files'}.zip`, 'application/zip').send(zipOf(present))
}

/** The same, for a file on the disk: pipeline(zipOf(entries), createWriteStream(...)). */
export function zipOf(entries: ZipEntry[]): Readable {
  const out = new PassThrough()
  const zip = new Zip((error, chunk, final) => {
    if (error) return void out.destroy(error)
    out.write(chunk)
    if (final) out.end()
  })
  const add = async () => {
    const taken = new Set<string>()
    for (const entry of entries) {
      const name = freeName(entry.name, taken)
      // What is packed already gets no smaller.
      const part = /\.(txt|csv|json|html|md|xml)$/i.test(name) ? new ZipDeflate(name) : new ZipPassThrough(name)
      zip.add(part)
      if ('content' in entry) part.push(strToU8(entry.content), true)
      else {
        for await (const chunk of createReadStream(onDisk(entry.path))) {
          part.push(chunk)
          if (out.destroyed) return
          // Somebody with a slow line must not fill the memory.
          if (out.writableNeedDrain) await Promise.race([once(out, 'drain'), once(out, 'close')])
        }
        part.push(new Uint8Array(), true)
      }
    }
    zip.end()
  }
  add().catch((error) => {
    if (!out.destroyed) log.error('A ZIP file could not be finished.', { error })
    out.destroy(error)
  })
  return out
}

/** No name leads out of the folder where somebody unpacks it, and two files with one name both stay. */
function freeName(name: string, taken: Set<string>): string {
  const whole = name
    .split('/')
    .map(cleanName)
    .map((part) => part.replace(/^\.+$/, '_').replace(/[<>:"|?*]/g, '_'))
    .join('/')
  const [, start = whole, ending = ''] = /^(.*?)(\.[^./]*)?$/.exec(whole) ?? []
  let free = whole
  for (let number = 2; taken.has(free.toLowerCase()); number++) free = `${start} (${number})${ending}`
  taken.add(free.toLowerCase())
  return free
}
