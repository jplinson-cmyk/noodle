import { Mistake } from '../mistake.ts'

/** A small reader and writer of XML, as much as a file of questions needs. A document type is never read, so nothing can be defined or fetched. */

export type Element = { name: string; attributes: Record<string, string>; children: Element[]; text: string }

const signs: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const broken = (): never => {
  throw new Mistake('This is not XML.')
}

const decode = (text: string): string =>
  text.replace(/&([^;&\s]{0,10})(;?)/g, (_, name: string, end: string) => {
    if (end === '') return broken()
    if (Object.hasOwn(signs, name)) return signs[name] as string
    const code = /^#(?:x([0-9a-f]+)|(\d+))$/i.exec(name)
    const point = code ? Number.parseInt(code[1] ?? (code[2] as string), code[1] ? 16 : 10) : 0
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : broken()
  })

/** One after the other: raw text, a comment, an instruction, a closing tag, an opening tag with its attributes, text. */
const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<\/([^\s<>/]+)\s*>|<([^\s<>/!?]+)((?:\s+[^\s=<>/]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/gy
const attribute = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

/** The one element that holds all others. Throws a Mistake when the text is not XML. */
export function parse(text: string): Element {
  const all: Element = { name: '', attributes: {}, children: [], text: '' }
  const open = [all]
  let end = 0
  for (const found of text.replace(/\r\n?/g, '\n').matchAll(token)) {
    const [whole, raw, closing, opening, attributes = '', alone, plain] = found
    const inside = open.at(-1) as Element
    end = found.index + whole.length
    if (raw !== undefined) inside.text += raw
    else if (plain !== undefined) inside.text += decode(plain)
    else if (closing !== undefined) {
      if (open.length === 1 || open.pop()?.name !== closing) broken()
    } else if (opening !== undefined) {
      const values = [...attributes.matchAll(attribute)].map(([, name, double, single]) => [name, decode(double ?? single ?? '')])
      const element = { name: opening, attributes: Object.fromEntries(values), children: [], text: '' }
      inside.children.push(element)
      if (alone === '') open.push(element)
    }
  }
  const [root] = all.children
  if (!root || all.children.length > 1 || all.text.trim() !== '' || open.length > 1 || end < text.replace(/\r\n?/g, '\n').length) return broken()
  return root
}

/** Without the signs that XML does not know. */
const encode = (text: string): string => text.replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/[&<>"\r]/g, (sign) => `&#${sign.charCodeAt(0)};`)

/** inside: text, or tags made by tag(). */
export function tag(name: string, inside: string | string[] = '', attributes: Record<string, string> = {}): string {
  const start = [name, ...Object.entries(attributes).map(([key, value]) => `${key}="${encode(value)}"`)].join(' ')
  return `<${start}>${typeof inside === 'string' ? encode(inside) : `\n${inside.join('\n')}\n`}</${name}>`
}
export const comment = (text: string): string => `<!-- ${encode(text).replace(/-(?=-|$)/g, '- ')} -->`
