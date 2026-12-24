import MarkdownIt from 'markdown-it'
import { letters, type QuestionType } from '../../../../shared/questions.ts'
import type { QuestionForm } from '../../../../shared/questions-form.ts'

/** What a file says of one question. The fields are not checked yet, and those it leaves out stay as in a new question. */
export type Found = { type: QuestionType; form: Record<string, unknown> & { name: string; text: string }; category?: string[] | null; tags?: string[]; id_number?: string | null }
export type Sent = { form: QuestionForm; category: string[] | null; tags: string[]; id_number: string | null }

export type Format = {
  types: readonly QuestionType[]
  /** A text in the list tells what is wrong with one question. Throws a Mistake when the whole file is not right. */
  read: (text: string) => (Found | string)[]
  /** Types it does not have are left out. */
  write: (questions: Sent[]) => string
}

// ---- Categories: "$course$/top/Animals/Birds". A slash in a name is written twice.

const deepest = 10

export const readPath = (path: string): string[] =>
  path
    .trim()
    .split(/(?<!\/)\/(?!\/)/)
    .map((name) => letters(name.replaceAll('//', '/').trim(), 200))
    .filter((name) => name !== '' && !/^(\$\w+\$|top)$/.test(name))
    .slice(0, deepest)

export const writePath = (names: string[]): string => ['$course$', 'top', ...names.map((name) => name.replaceAll('/', '//'))].join('/')

// ---- Files often hold HTML. Noodle keeps Markdown.

const { unescapeAll } = new MarkdownIt().utils
export const decodeHtml = (html: string): string => html.replace(/&#?\w{1,40};/g, (sign) => unescapeAll(sign))
export const withoutTags = (html: string): string => html.replace(/<!--[\s\S]*?-->|<\/?[a-z][^>]*>/gi, '')

// shortcut: tables, pictures and lists inside lists lose their layout. Use a real converter if teachers miss them.
export function fromHtml(html: string): string {
  const text = html
    .replace(/\s+/g, ' ')
    .replace(/<(br|\/p|\/div|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/?(strong|b)>/gi, '**')
    .replace(/<\/?(em|i)>/gi, '_')
  return decodeHtml(withoutTags(text))
    .replace(/[ \u00A0]*\n[ \u00A0]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
