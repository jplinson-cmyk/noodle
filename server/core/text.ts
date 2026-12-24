import { type ExpressionBuilder, type ReferenceExpression, type SqlBool, sql } from 'kysely'
import type { DB } from '../db/client.ts'

/** Text from outside, made fit for PostgreSQL, which takes no zero byte. Halves of letters would become other signs. */
export const clean = (text: string): string => text.replaceAll('\0', '').toWellFormed()

/** clean() for every text inside a value that came as JSON. */
export function cleanAll(value: unknown): unknown {
  if (typeof value === 'string') return clean(value)
  if (Array.isArray(value)) return value.map(cleanAll)
  if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value
  return Object.fromEntries(Object.entries(value).map(([key, inside]) => [clean(key), cleanAll(inside)]))
}

/** For text inside HTML that the server writes itself: emails, a table as a file. */
export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)

/** What an uploaded text file says. One saved by an older program is not UTF-8. */
export function ofFile(bytes: Uint8Array): string {
  try {
    return clean(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return clean(new TextDecoder('windows-1252').decode(bytes))
  }
}

/** For the address of a page or the name of a file: "Term 1: Énglish" becomes "term-1-english". */
export const slug = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '')

const escaped = (text: string) => text.replace(/[!%_]/g, '!$&')

/** For .where(): the column holds this text, small and capital letters alike. The signs % and _ stand for themselves. */
export const contains =
  <Tables extends keyof DB>(column: ReferenceExpression<DB, Tables>, text: string) =>
  (eb: ExpressionBuilder<DB, Tables>) =>
    sql<SqlBool>`${eb.ref(column as never)} ilike ${`%${escaped(text)}%`} escape '!'`
