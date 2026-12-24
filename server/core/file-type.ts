import { endingOf } from '../../shared/files.ts'

const inside: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
}
const old: Record<string, string> = { doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint' }

/** Bytes that a browser could take for a page. Only spaces and comments may stand before the first tag. */
const page = /^(\s|<!--[\s\S]*?-->|<\?xml[^>]*>)*<(!doctype\s+html|html|head|body|title|script|style|iframe|svg|meta|link|object|embed|form|img|a|div|table|h1|p|br|b)\b/i

/** The type of a file by its first bytes. The name only decides between things that begin alike. Null when it is none of the allowed ones. */
export function typeOf(start: Buffer, name: string): string | null {
  const ending = endingOf(name)
  const signs = start.toString('latin1', 0, 64)
  const four = signs.slice(0, 4)

  if (signs.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (signs.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (/^GIF8[79]a/.test(signs)) return 'image/gif'
  if (four === 'RIFF') return { WEBP: 'image/webp', WAVE: 'audio/wav' }[signs.slice(8, 12)] ?? null
  if (four === '\0\0\x01\0' && ending === 'ico') return 'image/x-icon'
  if (start.subarray(0, 1024).includes('%PDF-')) return 'application/pdf'
  if (signs.startsWith('{\\rtf')) return 'application/rtf'
  if (/^PK(\x03\x04|\x05\x06)/.test(signs)) return inside[ending] ?? 'application/zip'
  if (signs.startsWith('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1')) return old[ending] ?? 'application/x-ole-storage'
  if (four === 'OggS') return ending === 'webm' ? null : 'audio/ogg'
  if (signs.startsWith('\x1a\x45\xdf\xa3')) return 'video/webm'
  if (/^(ID3|\xff[\xe2-\xe7\xf2-\xf7\xfa-\xff])/.test(signs)) return 'audio/mpeg'
  if (/^(ftyp|moov|mdat|wide|free|skip)$/.test(signs.slice(4, 8))) return ending === 'm4a' ? 'audio/mp4' : ending === 'mov' ? 'video/quicktime' : 'video/mp4'

  if (/^\xff\xfe|^\xfe\xff/.test(signs)) return ending === 'csv' ? 'text/csv' : 'text/plain'
  if (start.includes(0) || page.test(start.toString('utf8').replace(/^\ufeff/, ''))) return null
  return ending === 'csv' ? 'text/csv' : 'text/plain'
}
