import { type QuestionType, shorten, squish } from '../../../../shared/questions.ts'
import type { QuestionForm } from '../../../../shared/questions-form.ts'
import { isNumeric } from '../key.ts'
import { Mistake } from '../mistake.ts'
import { type Format, type Found, fromHtml, readPath, writePath } from './format.ts'

/** GIFT text files. Questions are separated by blank lines: ::Name:: Text {=right ~wrong #feedback ####general feedback} */

type Clean = (text: string) => string
type Part = { sign: string; fraction: number | null; text: string; feedback: string }
type Answers = { type: QuestionType; fields?: Record<string, unknown> }

// ---- Characters written with a backslash, kept out of the way under characters nobody types.

const special = ['\\', '~', '=', '#', '{', '}', ':', '\n']
const hidden = (index: number) => String.fromCharCode(0xe000 + index)
const protect = (text: string) => text.replace(/\\([\\~=#{}:n])/g, (_, sign: string) => hidden(special.indexOf(sign === 'n' ? '\n' : sign)))
const show = (text: string) => text.replace(/[\ue000-\ue007]/g, (sign) => special[sign.charCodeAt(0) - 0xe000] as string).trim()
const hide = (text: string) =>
  text
    .replaceAll('\r', '')
    .trim()
    .replace(/[\\~=#{}:\n]/g, (sign) => (sign === '\n' ? '\\n' : `\\${sign}`))

// ---- Reading

function read(text: string): (Found | string)[] {
  const plain = protect(text.replace(/\r\n?/g, '\n').replace(/^[ \t]*\/\/.*$/gm, ''))
  const questions: (Found | string)[] = []
  let category: string[] | null = null
  for (const part of plain.split(/\n[ \t]*\n\s*/)) {
    const path = /^\s*\$CATEGORY:[ \t]*(.+)$/m.exec(part)
    if (path) category = readPath(show(path[1] as string))
    const block = (path ? part.replace(path[0], () => '') : part).trim()
    if (block === '') continue
    try {
      questions.push({ ...question(block), category })
    } catch (error) {
      if (!(error instanceof Mistake)) throw error
      questions.push(`${shorten(show(block), 50)}: ${error.message}`)
    }
  }
  return questions
}

/** Where an answer can stand in the middle of its text. */
const withGap: QuestionType[] = ['single_choice', 'multiple_choice', 'short_answer', 'numeric']

function question(whole: string): Found {
  const [start = '', title = ''] = /^::([\s\S]*?)::\s*/.exec(whole) ?? []
  const [kind = '', written = ''] = /^\[(html|moodle|plain|markdown)\]\s*/.exec(whole.slice(start.length)) ?? []
  const block = whole.slice(start.length + kind.length)
  const clean: Clean = (text) => (written === 'html' || written === 'moodle' ? fromHtml(show(text)) : show(text))
  const named = (text: string) => ({ name: show(title) || shorten(text, 80), text })

  const open = block.indexOf('{')
  const close = block.lastIndexOf('}')
  if (open < 0) return { type: 'description', form: named(clean(block)) }
  if (close < open) throw new Mistake('the closing } is missing.')

  const code = block.slice(open + 1, close).trim()
  const cut = code.indexOf('####')
  const { type, fields } = answers((cut < 0 ? code : code.slice(0, cut)).trim(), clean)
  const parts = [clean(block.slice(0, open)), clean(block.slice(close + 1))].filter((part, index) => part !== '' || index === 0)
  return { type, form: { ...named(parts.join(withGap.includes(type) ? ' _____ ' : '\n\n')), general_feedback: cut < 0 ? '' : clean(code.slice(cut + 4)), ...fields } }
}

function answers(code: string, clean: Clean): Answers {
  if (code === '') return { type: 'essay' }

  const [, said, wrong = '', right = ''] = /^(T|TRUE|F|FALSE)\s*(?:#([\s\S]*?))?(?:#([\s\S]*))?$/i.exec(code) ?? []
  if (said) {
    const [is, isNot] = said.toUpperCase().startsWith('T') ? ['true', 'false'] : ['false', 'true']
    return { type: 'true_false', fields: { right: is, [`feedback_${isNot}`]: clean(wrong), [`feedback_${is}`]: clean(right) } }
  }
  if (code.startsWith('#')) return { type: 'numeric', fields: { answers: parts(code.slice(1), clean).map(number) } }

  const all = parts(code, clean)
  if (all.every((part) => part.sign === '=')) {
    const pairs = all.filter((part) => part.text.includes('->'))
    if (pairs.length === 0)
      return { type: 'short_answer', fields: { answers: all.map(({ text, fraction, feedback }) => ({ text, fraction: fraction ?? 100, feedback, tolerance: 0 })) } }
    if (pairs.length < all.length) throw new Mistake('some answers have an arrow -> and others do not.')
    return { type: 'matching', fields: { pairs: pairs.map(({ text }) => ({ stem: text.slice(0, text.indexOf('->')).trim(), answer: text.slice(text.indexOf('->') + 2).trim() })) } }
  }
  return {
    type: all.some((part) => part.sign === '=') ? 'single_choice' : 'multiple_choice',
    fields: { choices: all.map(({ sign, text, fraction, feedback }) => ({ text, fraction: fraction ?? (sign === '=' ? 100 : 0), feedback })) },
  }
}

/** Cuts "=%50%text#feedback ~other" into its answers. */
const parts = (code: string, clean: Clean): Part[] =>
  code
    .trim()
    .split(/(?=[~=])/)
    .map((part) => {
      const [, sign = '', fraction, text = '', feedback = ''] = /^([~=]?)\s*(?:%(-?\d+(?:\.\d+)?)%)?([^#]*)(?:#([\s\S]*))?$/.exec(part.trim()) ?? []
      return { sign: sign || '=', fraction: fraction === undefined ? null : Number(fraction), text: clean(text), feedback: clean(feedback) }
    })

/** 3.14, 3.14:0.01 or 3.1..3.2 */
function number({ text, fraction, feedback }: Part) {
  let [value = '', tolerance = '0'] = text.split(':').map((part) => part.trim())
  const [, from = '', to = ''] = /^(\S+?)\s*\.\.\s*(\S+)$/.exec(text) ?? []
  if (isNumeric(from) && isNumeric(to)) {
    value = String((Number(from) + Number(to)) / 2)
    tolerance = String(Math.abs(Number(to) - Number(from)) / 2)
  }
  if (!isNumeric(value) || !isNumeric(tolerance)) throw new Mistake(`"${text}" is not a number.`)
  return { text: value, tolerance: Number(tolerance), fraction: fraction ?? 100, feedback }
}

// ---- Writing

const types = ['single_choice', 'multiple_choice', 'true_false', 'short_answer', 'numeric', 'essay', 'matching', 'description'] as const

function written(form: QuestionForm): string | null {
  const row = (sign: string, { fraction, feedback }: { fraction: number; feedback: string }, text: string) => {
    const usual = fraction === (sign === '=' ? 100 : 0)
    return `\n\t${sign}${usual ? '' : `%${fraction}%`}${text}${feedback.trim() === '' ? '' : `#${hide(feedback)}`}`
  }
  const filled = <Row extends { text: string }>(rows: Row[]) => rows.filter((one) => one.text.trim() !== '')
  switch (form.type) {
    case 'essay':
      return ''
    case 'true_false': {
      const [right, wrong] = form.right === 'true' ? [form.feedback_true, form.feedback_false] : [form.feedback_false, form.feedback_true]
      return `${form.right.toUpperCase()}#${hide(wrong)}#${hide(right)}`
    }
    case 'single_choice':
      return filled(form.choices)
        .map((one) => row(one.fraction === 100 ? '=' : '~', one, hide(one.text)))
        .join('')
    case 'multiple_choice':
      return filled(form.choices)
        .map((one) => row('~', one, hide(one.text)))
        .join('')
    case 'short_answer':
      return filled(form.answers)
        .map((one) => row('=', one, hide(one.text)))
        .join('')
    case 'numeric':
      return `#${filled(form.answers)
        .map((one) => row('=', one, `${one.text}:${one.tolerance}`))
        .join('')}`
    case 'matching':
      return form.pairs
        .filter((pair) => pair.answer.trim() !== '')
        .map((pair) => `\n\t=${hide(pair.stem)} -> ${hide(pair.answer)}`)
        .join('')
    default:
      return null
  }
}

function write(questions: Sent[]): string {
  const lines = ['// Questions from Noodle']
  let category = ''
  for (const { form, category: names } of questions) {
    const path = names ? writePath(names) : ''
    if (path !== category) lines.push(`$CATEGORY: ${path}`)
    category = path
    const answer = written(form)
    const text = `::${hide(form.name)}::[markdown]${hide(form.text)}`
    if (form.type === 'description') lines.push(text)
    else if (answer === null) lines.push(`// Left out, because GIFT has no such type: ${squish(form.name)}`)
    else lines.push(`${text} {${answer}${form.general_feedback.trim() === '' ? '' : `\n\t####${hide(form.general_feedback)}`}}`)
  }
  return `${lines.join('\n\n')}\n`
}
type Sent = Parameters<Format['write']>[0][number]

export const gift: Format = { types, read, write }
