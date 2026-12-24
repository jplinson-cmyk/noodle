import { shorten } from '../../../shared/questions.ts'
import { blankForm, newId, questionForm } from '../../../shared/questions-form.ts'
import type { Format as FormatName } from '../../../shared/questions-pages.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { FieldErrors } from '../../core/errors.ts'
import { slug } from '../../core/text.ts'
import { add, addCategory, type NewQuestion, tree, whole } from './bank.ts'
import type { Version } from './engine.ts'
import { closest, type NewVersion, toForm, toVersion } from './fields.ts'
import { aiken } from './formats/aiken.ts'
import type { Format, Found } from './formats/format.ts'
import { gift } from './formats/gift.ts'
import { moodleXml } from './formats/moodle-xml.ts'
import { Mistake } from './mistake.ts'

/** Moves questions between the bank and files. */

const formats: Record<FormatName, Format> = { aiken, gift, xml: moodleXml }

type Import = {
  format: FormatName
  text: string
  /** Put questions in the categories the file names, below the chosen one. */
  fileCategories: boolean
  /** A grade that is not in the list becomes the nearest one that is. */
  nearest: boolean
  /** One bad question stops everything. */
  allOrNothing: boolean
}

/** Every question goes through the same checks as in the editor. */
export async function importQuestions(ctx: PersonContext, courseId: number, into: { id: number; name: string }, { format, text, fileCategories, nearest, allOrNothing }: Import) {
  const problems: string[] = []
  const ready: (Found & { version: NewVersion })[] = []
  for (const question of readFile(formats[format], text)) {
    const version = typeof question === 'string' ? question : versionOf(question, nearest)
    if (typeof question === 'string' || typeof version === 'string') problems.push(version as string)
    else ready.push({ ...question, version })
  }
  if (ready.length + problems.length === 0) problems.push('No questions were found in this file.')
  if (ready.length === 0 || (allOrNothing && problems.length > 0)) return { names: [], problems }

  await inTransaction(ctx, async (ctx) => {
    const place = await placer(ctx, courseId, into)
    const questions: NewQuestion[] = []
    for (const { version, category, tags, id_number } of ready) questions.push({ version, tags, id_number, category_id: await place(fileCategories ? (category ?? []) : []) })
    await add(ctx, questions)
    await audit(ctx, 'questions.imported', { subject: ['course', courseId], courseId, data: { count: ready.length } })
  })
  return { names: ready.map((question) => question.version.name), problems }
}

function readFile(format: Format, text: string): (Found | string)[] {
  try {
    return format.read(text)
  } catch (error) {
    if (error instanceof Mistake) return [error.message]
    throw error
  }
}

/** The question as the editor would save it, or what is wrong with it. */
function versionOf({ type, form }: Found, nearest: boolean): NewVersion | string {
  const problem = (messages: string[]) => `${shorten(form.name, 60)}: ${[...new Set(messages)].slice(0, 2).join(' ')}`
  const fields: Record<string, unknown> = { ...blankForm(type), ...form, type }
  // 33.333 in a file is the 33.33333 of the list.
  const graded = (row: { fraction: number }) => {
    const grade = closest(row.fraction)
    return { id: newId(), ...row, fraction: nearest || Math.abs(grade - row.fraction) < 0.01 ? grade : row.fraction }
  }
  for (const list of ['choices', 'answers']) if (Array.isArray(form[list])) fields[list] = form[list].map(graded)

  const checked = questionForm.safeParse(fields)
  if (!checked.success) return problem(checked.error.issues.map((issue) => issue.message))
  try {
    return toVersion(checked.data)
  } catch (error) {
    const cause = error instanceof Error ? error.cause : null
    if (cause instanceof FieldErrors) return problem(Object.values(cause.fields))
    throw error
  }
}

/** Finds the category for a path of names below this one, and makes what is missing. */
async function placer(ctx: Context, courseId: number, into: { id: number; name: string }) {
  const key = (parentId: number | null, name: string) => `${parentId} ${name}`
  const known = new Map((await tree(ctx, courseId)).toReversed().map((one) => [key(one.parent_id, one.name), one.id]))
  return async ([first, ...rest]: string[]): Promise<number> => {
    let id = into.id
    // The export of a category starts with its own name.
    for (const name of first === undefined || first === into.name ? rest : [first, ...rest]) {
      const next = known.get(key(id, name)) ?? (await addCategory(ctx, courseId, { parent_id: id, name, info: null, id_number: null }))
      known.set(key(id, name), next)
      id = next
    }
    return id
  }
}

type Export = { format: FormatName; subcategories: boolean; writeCategories: boolean }

export async function exportQuestions(ctx: PersonContext, courseId: number, category: { id: number; name: string }, { format, subcategories, writeCategories }: Export) {
  const above = new Map((await tree(ctx, courseId)).map((one) => [one.id, one]))
  const path = (id: number | null): string[] => {
    const one = id === null ? undefined : above.get(id)
    return one ? [...path(one.parent_id), one.name] : []
  }
  const { types, write } = formats[format]
  const questions = await whole(ctx, courseId, category.id, subcategories)
  const count = questions.filter((question) => (types as readonly string[]).includes(question.type)).length
  const text = write(
    questions.map(({ category_id, tags, id_number, ...version }) => ({
      form: toForm(version as unknown as Version & { name: string; default_mark: number }),
      category: writeCategories ? path(category_id) : null,
      tags,
      id_number,
    })),
  )
  if (count > 0) await audit(ctx, 'questions.exported', { subject: ['course', courseId], courseId, data: { count } })
  const made = new Date().toISOString()
  return {
    name: `questions-${slug(category.name) || 'category'}-${made.slice(0, 10).replaceAll('-', '')}-${made.slice(11, 16).replace(':', '')}.${format === 'xml' ? 'xml' : 'txt'}`,
    text: count > 0 ? text : '',
    count,
    left_out: questions.length - count,
  }
}
