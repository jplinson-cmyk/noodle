import { createHash } from 'node:crypto'
import { extensions } from '../../../shared/assignments.ts'
import { round } from '../../../shared/grades.ts'
import { type Choice, maxFiles, type QuestionType, squish } from '../../../shared/questions.ts'
import { blankForm, emptyRows, type FormOf, grades, type QuestionForm, wildcardsIn } from '../../../shared/questions-form.ts'
import { fieldErrors } from '../../core/errors.ts'
import { parseCloze } from './cloze.ts'
import type { Content, Version } from './engine.ts'
import { draw, steps } from './formula.ts'
import type { Key, KeyAnswer } from './key.ts'
import { Mistake } from './mistake.ts'

/** The way from the fields of the editor to a stored version, and back. */

export type NewVersion = { type: QuestionType; name: string; text: string; default_mark: number; general_feedback: string | null; content: Content | null; answer_key: Key | null }
type Stored = Version & { name: string; default_mark: number }

const filled = (text: string | null | undefined): text is string => (text ?? '').trim() !== ''
const fail = (field: string, message: string): never => fieldErrors({ [`form.${field}`]: message })
const sum = (numbers: number[]): number => numbers.reduce((total, number) => total + number, 0)
/** The texts that say something, by the same names. */
const onlyFilled = <Name extends string>(texts: Partial<Record<Name, string>>) =>
  Object.fromEntries(Object.entries<string | undefined>(texts).filter(([, text]) => filled(text))) as Partial<Record<Name, string>>
const orNull = <Value extends object>(value: Value): Value | null => (Object.keys(value).length > 0 ? value : null)

/** The same text always gets the same id, and the id says nothing about the right answer. */
export const idFor = (text: string): string => `o${createHash('md5').update(text).digest('hex').slice(0, 10)}`

/** The grade in the list nearest to this one. */
export const closest = (fraction: number): number => grades.toSorted((one, other) => Math.abs(one - fraction) - Math.abs(other - fraction))[0] as number

// ---- To the database

/** form: already checked by questionForm. Errors stand under "form.". */
export function toVersion(form: QuestionForm): NewVersion {
  const { content, key } = partsOf(form)
  if ('combined' in form) {
    const combined = orNull(onlyFilled(form.combined))
    if (combined) key.combined = combined
    if (form.show_count) key.show_count = true
  }
  if ('penalty' in form) {
    key.penalty = form.penalty
    const hints = form.hints.filter((hint) => filled(hint.text))
    if (hints.length > 0) key.hints = hints
  }
  if ('shuffle' in form) content.shuffle = form.shuffle

  return {
    type: form.type,
    name: form.name.trim(),
    text: form.text,
    default_mark: form.type === 'description' ? 0 : form.default_mark,
    general_feedback: filled(form.general_feedback) ? form.general_feedback : null,
    content: orNull(content),
    answer_key: orNull(key),
  }
}

type Parts = { content: Content; key: Key }

function partsOf(form: QuestionForm): Parts {
  switch (form.type) {
    case 'single_choice':
    case 'multiple_choice':
      return choices(form)
    case 'true_false':
      return {
        content: {
          options: [
            { id: 'true', text: 'True' },
            { id: 'false', text: 'False' },
          ],
        },
        key: { correct: [form.right], feedback: onlyFilled({ true: form.feedback_true, false: form.feedback_false }) as Record<string, string> },
      }
    case 'short_answer':
      return {
        content: {},
        key: { answers: answersOf(form).map(({ text, fraction, feedback }) => ({ text: squish(text), fraction, feedback })), case_sensitive: form.case_sensitive },
      }
    case 'numeric':
      return numeric(form)
    case 'calculated':
      return calculated(form)
    case 'matching':
      return matching(form)
    case 'gap_select':
      return gapSelect(form)
    case 'ordering':
      return ordering(form)
    case 'cloze':
      return cloze(form)
    case 'essay':
      return essay(form)
    case 'description':
      return { content: {}, key: {} }
  }
}

function choices(form: FormOf<'single_choice'> | FormOf<'multiple_choice'>): Parts {
  const many = form.type === 'multiple_choice'
  const rows = form.choices.filter((row) => filled(row.text)).map((row) => ({ ...row, text: row.text.trim() }))
  const above = rows.filter((row) => row.fraction > 0)
  const total = sum(above.map((row) => row.fraction))

  if (rows.length < 2) fail('choices', 'Write at least two choices.')
  if (new Set(rows.map((row) => row.text)).size < rows.length) fail('choices', 'Two choices have the same text.')
  if (!many && !rows.some((row) => row.fraction >= 100)) fail('choices', 'One choice must be worth 100%.')
  if (many && above.length === 0) fail('choices', 'Give at least one choice a grade above zero.')
  if (many && !form.all_or_nothing && Math.abs(total - 100) > 0.1) fail('choices', `The grades above zero must add up to 100%. Now they add up to ${round(total, 2)}%.`)

  const key: Key = {
    correct: (many ? above : rows.filter((row) => row.fraction >= 100)).map((row) => row.id),
    feedback: onlyFilled(Object.fromEntries(rows.map((row) => [row.id, row.feedback]))) as Record<string, string>,
  }
  if (!many || !form.all_or_nothing) key.fractions = Object.fromEntries(rows.map((row) => [row.id, row.fraction]))
  return { content: { options: rows.map(({ id, text }) => ({ id, text })), numbering: form.numbering, instructions: form.instructions }, key }
}

function answersOf(form: { answers: FormOf<'numeric'>['answers'] }) {
  const answers = form.answers.filter((answer) => filled(answer.text))
  if (answers.length === 0) fail('answers.0.text', 'Write at least one answer.')
  if (!answers.some((answer) => answer.fraction >= 100)) fail('answers.0.fraction', 'One answer must be worth 100%.')
  return answers
}

function numeric(form: FormOf<'numeric'>): Parts {
  const key: Key = { answers: answersOf(form).map(({ text, fraction, feedback, tolerance }) => ({ value: Number(text), fraction, feedback, tolerance })) }
  if (form.unit_mode === 'none') return { content: {}, key }

  const units = form.units.filter((unit) => filled(unit.name)).map((unit) => ({ ...unit, name: unit.name.trim() }))
  if (units.length === 0) fail('units.0.name', 'Write at least one unit.')
  return {
    content: { unit_input: form.unit_input, ...(form.unit_input === 'select' && { units: units.map((unit) => unit.name) }) },
    key: { ...key, unit_mode: form.unit_mode, unit_penalty: form.unit_penalty, units },
  }
}

function calculated(form: FormOf<'calculated'>): Parts {
  const answers = answersOf(form).map(({ text, fraction, feedback, tolerance }) => ({ value: squish(text), fraction, feedback, tolerance }))
  const known = form.wildcards.map((wildcard) => wildcard.name)
  const missing = wildcardsIn(form.text, ...answers.map((answer) => answer.value)).filter((name) => !known.includes(name))
  if (missing.length > 0) fail('wildcards', `Set the numbers for ${missing.map((name) => `{${name}}`).join(', ')}.`)

  for (const [index, wildcard] of form.wildcards.entries()) {
    const [lowest, highest] = steps(wildcard)
    if (lowest > highest) fail(`wildcards.${index}.max`, `No number with ${wildcard.decimals} decimal places lies between the lowest and the highest.`)
  }
  const key: Key = { wildcards: form.wildcards, decimals: form.decimals, answers }
  explained('answers.0.text', () => draw('', key))
  return { content: {}, key }
}

function matching(form: FormOf<'matching'>): Parts {
  const options = new Map<string, Choice>()
  const stems: Choice[] = []
  const pairs: Record<string, string> = {}
  for (const row of form.pairs.filter((pair) => filled(pair.answer))) {
    const answer = squish(row.answer)
    options.set(answer, { id: idFor(answer), text: answer })
    if (!filled(row.stem)) continue
    const stem = row.stem.trim()
    stems.push({ id: idFor(stem), text: stem })
    pairs[idFor(stem)] = idFor(answer)
  }
  if (stems.length < 2 || options.size < 3) fail('pairs', 'Write at least two items and three different answers. An answer without an item is an extra wrong one.')
  if (Object.keys(pairs).length < stems.length) fail('pairs', 'Two items have the same text.')
  return { content: { stems, options: [...options.values()] }, key: { pairs } }
}

function gapSelect(form: FormOf<'gap_select'>): Parts {
  // Places matter: [[2]] is the second word. So only empty rows at the end may go.
  const words = form.words.slice(0, form.words.findLastIndex((word) => filled(word.text)) + 1)
  const used = [...form.text.matchAll(/\[\[(\d+)\]\]/g)].map((found) => Number(found[1]))
  if (used.length === 0) fail('text', 'Write [[1]] in the text where the first word belongs.')
  for (const number of used) if (!filled(words[number - 1]?.text)) fail('words', `The text uses [[${number}]], but word ${number} is empty.`)
  return { content: { choices: words.map(({ text, group }) => ({ id: idFor(`${group}${text}`), text: text.trim(), group })) }, key: {} }
}

function ordering(form: FormOf<'ordering'>): Parts {
  const items = form.items.filter((item) => filled(item.text)).map((item) => ({ id: idFor(item.text.trim()), text: item.text.trim() }))
  if (items.length < 3) fail('items', 'Write at least three items.')
  return { content: { items }, key: { order: items.map((item) => item.id) } }
}

function cloze(form: FormOf<'cloze'>): Parts {
  const { keys, ...content } = explained('text', () => parseCloze(form.text))
  return { content, key: { gaps: keys } }
}

function essay(form: FormOf<'essay'>): Parts {
  const { format, required, lines, template, attachments, attachments_required, max_file_mb } = form
  if (format === 'none' && attachments === 0) fail('attachments', 'Without a text box the answer has to be a file, so allow at least one.')
  if (attachments_required > maxFiles(form)) fail('attachments_required', 'You cannot require more files than you allow.')
  return {
    content: { format, required, lines, template, attachments, attachments_required, file_types: extensions(form.file_types), max_file_mb },
    key: { grader_info: form.grader_info },
  }
}

/** A Mistake becomes the message of this field. */
function explained<Result>(field: string, work: () => Result): Result {
  try {
    return work()
  } catch (error) {
    if (error instanceof Mistake) return fail(field, error.message)
    throw error
  }
}

// ---- From the database

/** The form filled from a stored version. */
export function toForm(version: Stored): QuestionForm {
  const content = (version.content ?? {}) as Content
  const key = (version.answer_key ?? {}) as Key
  const type = version.type as QuestionType
  const every = { name: version.name, text: version.text, default_mark: version.default_mark, general_feedback: version.general_feedback ?? '' }
  const scored = { ...every, penalty: key.penalty ?? 33.33333, hints: (key.hints ?? []).map(({ text, clear = false, count = false }) => ({ text, clear, count })) }
  const inParts = { ...scored, combined: { correct: '', partial: '', incorrect: '', ...key.combined }, show_count: key.show_count ?? false }
  const shuffle = content.shuffle ?? false

  switch (type) {
    case 'single_choice':
    case 'multiple_choice':
      return {
        type,
        ...inParts,
        shuffle,
        all_or_nothing: type === 'multiple_choice' && !key.fractions,
        numbering: content.numbering ?? 'none',
        instructions: content.instructions ?? true,
        choices: choicesFrom(type, content, key),
      }
    case 'true_false':
      return { type, ...scored, right: key.correct?.[0] === 'false' ? 'false' : 'true', feedback_true: key.feedback?.true ?? '', feedback_false: key.feedback?.false ?? '' }
    case 'short_answer':
      return {
        type,
        ...scored,
        case_sensitive: key.case_sensitive ?? false,
        answers: answersFrom(key.answers ?? (key.accepted ?? []).map((text) => ({ text, fraction: 100 }))),
      }
    case 'numeric':
      return {
        type,
        ...scored,
        answers: answersFrom(key.answers ?? [{ value: key.value, tolerance: key.tolerance, fraction: 100 }]),
        unit_mode: key.unit_mode ?? 'none',
        unit_input: content.unit_input ?? 'text',
        unit_penalty: key.unit_penalty ?? 0.1,
        units: key.units?.length ? key.units : emptyRows('units', 2),
      }
    case 'calculated':
      return { type, ...scored, answers: answersFrom(key.answers ?? []), decimals: key.decimals ?? 2, wildcards: key.wildcards ?? [] }
    case 'matching':
      return { type, ...inParts, shuffle, pairs: pairsFrom(content, key) }
    case 'gap_select':
      return { type, ...inParts, shuffle, words: (content.choices ?? []).map(({ text, group }) => ({ text, group })) }
    case 'ordering':
      return { type, ...inParts, items: (content.items ?? []).map(({ text }) => ({ text })) }
    case 'cloze':
      return { type, ...scored }
    case 'essay':
      return {
        type,
        ...every,
        format: content.format ?? 'plain',
        required: content.required ?? false,
        lines: content.lines ?? 10,
        template: content.template ?? '',
        grader_info: key.grader_info ?? '',
        attachments: content.attachments ?? 0,
        attachments_required: content.attachments_required ?? 0,
        file_types: (content.file_types ?? []).join(', '),
        max_file_mb: content.max_file_mb ?? null,
      }
    case 'description':
      return { type, ...every }
    default:
      return blankForm(type)
  }
}

function choicesFrom(type: string, content: Content, key: Key) {
  const correct = key.correct ?? []
  // A key without fractions is all or nothing.
  const share = closest(type === 'multiple_choice' ? 100 / Math.max(1, correct.length) : 100)
  return (content.options ?? []).map(({ id, text }) => ({
    id,
    text,
    fraction: key.fractions?.[id] ?? (correct.includes(id) ? share : 0),
    feedback: key.feedback?.[id] ?? '',
  }))
}

function answersFrom(answers: KeyAnswer[]) {
  const rows = answers.map((answer) => ({
    text: String(answer.text ?? answer.value ?? ''),
    fraction: answer.fraction ?? 100,
    feedback: answer.feedback ?? '',
    tolerance: Number(answer.tolerance ?? 0),
  }))
  return rows.length > 0 ? rows : emptyRows('answers', 1)
}

function pairsFrom({ stems = [], options = [] }: Content, { pairs = {} }: Key) {
  const text = new Map(options.map((option) => [option.id, option.text]))
  const used = new Set(Object.values(pairs))
  return [
    ...stems.map((stem) => ({ stem: stem.text, answer: text.get(pairs[stem.id] ?? '') ?? '' })),
    ...options.filter((option) => !used.has(option.id)).map((option) => ({ stem: '', answer: option.text })),
  ]
}
