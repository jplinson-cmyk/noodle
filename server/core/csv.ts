/** Cells that no spreadsheet runs as a formula, the way back, and a file read into cells. */

/**
 * The start of a cell, and inside it each sign that ends a cell elsewhere: Excel separates with the sign of its region,
 * whatever the file uses. The file's own comma is safe, because such a cell stands between double quotes.
 */
const start = (separator: string, quote = '') => new RegExp(`(?:^|(?<=[${separator === ',' ? ';' : ',;'}\\t\\r\\n]))${quote}(?='*[ "\\x0B\\f]*[=+\\-@])`, 'g')

/** A quote in front of every place where a formula could begin makes it text. */
export const cell = (text: string, separator = ','): string => text.replace(start(separator), "'")

/** The cell as it was before cell() put its quotes in. */
export const plain = (text: string, separator = ','): string => text.replace(start(separator, "'"), '')

/** One line of a CSV file, without its end. */
export const line = (cells: string[], separator = ','): string => cells.map((text) => (/[",\r\n\t ;]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text)).join(separator)

/**
 * Rows of cells. Rows with nothing in them are left out, and numbers says which row of the spreadsheet each one is. The
 * separator is found in the first line: comma, semicolon or tab.
 */
export function readCsv(text: string): { rows: string[][]; numbers: number[]; separator: string } {
  const source = text.replace(/^\ufeff/, '')
  const [first = ''] = source.replace(/"[^"]*"/g, '').split(/[\r\n]/, 1)
  const count = (sign: string) => first.split(sign).length
  const separator = [',', ';', '\t'].reduce((best, sign) => (count(sign) > count(best) ? sign : best))

  const rows: string[][] = []
  const numbers: number[] = []
  let number = 0
  let row: string[] = []
  let value = ''
  let quoted = false
  const endCell = () => {
    row.push(value)
    value = ''
  }
  const endRow = () => {
    endCell()
    number++
    if (row.some((one) => one.trim() !== '')) {
      rows.push(row)
      numbers.push(number)
    }
    row = []
  }
  for (let i = 0; i < source.length; i++) {
    const sign = source[i] as string
    if (quoted) {
      if (sign !== '"') value += sign
      else if (source[i + 1] === '"') value += source[++i]
      else quoted = false
    } else if (sign === '"' && value === '') quoted = true
    else if (sign === separator) endCell()
    else if (sign === '\n' || sign === '\r') {
      if (sign === '\r' && source[i + 1] === '\n') i++
      endRow()
    } else value += sign
  }
  if (value !== '' || row.length > 0) endRow()
  return { rows, numbers, separator }
}
