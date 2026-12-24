import { round } from '../../../../shared/grades.ts'
import { letters, type QuestionType, questionTypeKeys, shorten, squish } from '../../../../shared/questions.ts'
import type { QuestionForm } from '../../../../shared/questions-form.ts'
import { Mistake } from '../mistake.ts'
import { decodeHtml, type Format, type Found, fromHtml, readPath, type Sent, withoutTags, writePath } from './format.ts'
import { comment, type Element, parse, tag } from './xml.ts'

/** Question files in the XML exchange format of Moodle, to bring questions in and take them out. */

const names = {
  single_choice: 'multichoice',
  true_false: 'truefalse',
  short_answer: 'shortanswer',
  numeric: 'numerical',
  essay: 'essay',
  matching: 'matching',
  description: 'description',
  cloze: 'cloze',
  gap_select: 'gapselect',
  ordering: 'ordering',
} as const
type Known = keyof typeof names

// ---- Reading

const all = (element: Element | undefined, name: string): Element[] => element?.children.filter((child) => child.name === name) ?? []
const child = (element: Element | undefined, name: string): Element | undefined => element?.children.find((child) => child.name === name)
/** What stands in this child, on its own or in its <text>. */
const said = (element: Element | undefined, name: string): string => child(element, name)?.text.trim() ?? ''

function textOf(element: Element | undefined): string {
  const text = child(element, 'text')?.text ?? ''
  // Answers of short questions are marked "moodle_auto_format" but are plain words.
  const isHtml = ['html', 'moodle_auto_format'].includes(element?.attributes.format ?? '') && text !== withoutTags(decodeHtml(text))
  return isHtml ? fromHtml(text) : text.trim()
}
const isYes = (element: Element, name: string, otherwise: boolean): boolean => (said(element, name) === '' ? otherwise : ['1', 'true'].includes(said(element, name).toLowerCase()))
const whole = (element: Element, name: string, min: number, max: number, otherwise = 0): number =>
  Math.min(max, Math.max(min, Number.parseInt(said(element, name), 10) || otherwise))

function read(text: string): (Found | string)[] {
  // A document type can define entities that read files or fill the memory. Question files never have one.
  if (/<!(doctype|entity)/i.test(text)) throw new Mistake('This file has a document type, which is not allowed.')
  const notXml = new Mistake('This is not a file with questions in Moodle XML.')
  let quiz: Element
  try {
    quiz = parse(text)
  } catch (error) {
    throw error instanceof Mistake ? notXml : error
  }
  if (quiz.name !== 'quiz') throw notXml

  let category: string[] | null = null
  return all(quiz, 'question').flatMap((question) => {
    const { type = '' } = question.attributes
    if (type === 'category') {
      category = readPath(said(child(question, 'category'), 'text'))
      return []
    }
    const name = letters(squish(said(child(question, 'name'), 'text')), 250)
    const known = (Object.keys(names) as Known[]).find((key) => names[key] === type)
    return [known ? { ...found(known, question, name), category } : `${name || '?'}: questions of the type "${shorten(type, 40)}" cannot be imported.`]
  })
}

type Row = { text: string; fraction: number; feedback: string; tolerance: number }

function found(type: Known, xml: Element, name: string): Found {
  const text = textOf(child(xml, 'questiontext'))
  const many = type === 'single_choice' && !isYes(xml, 'single', true)
  const answers = all(xml, 'answer').map((answer) => ({
    text: textOf(answer),
    fraction: Number(answer.attributes.fraction) || 0,
    feedback: textOf(child(answer, 'feedback')),
    tolerance: Number(said(answer, 'tolerance')),
  }))
  return {
    type: many ? 'multiple_choice' : type,
    form: {
      name: name || shorten(text, 80),
      text,
      default_mark: child(xml, 'defaultgrade') ? round(Number(said(xml, 'defaultgrade')), 2) : 1,
      general_feedback: textOf(child(xml, 'generalfeedback')),
      penalty: round(100 * Number(said(xml, 'penalty')), 5),
      hints: all(xml, 'hint').map((hint) => ({ text: textOf(hint), clear: child(hint, 'clearwrong') !== undefined, count: child(hint, 'shownumcorrect') !== undefined })),
      combined: {
        correct: textOf(child(xml, 'correctfeedback')),
        partial: textOf(child(xml, 'partiallycorrectfeedback')),
        incorrect: textOf(child(xml, 'incorrectfeedback')),
      },
      show_count: child(xml, 'shownumcorrect') !== undefined,
      shuffle: isYes(xml, 'shuffleanswers', false),
      ...fieldsOf(type, xml, text, answers),
    },
    tags: all(child(xml, 'tags'), 'tag').map((one) => said(one, 'text')),
    id_number: letters(said(xml, 'idnumber'), 100) || null,
  }
}

function fieldsOf(type: Known, xml: Element, text: string, answers: Row[]): Record<string, unknown> {
  switch (type) {
    case 'single_choice': {
      const numbering = said(xml, 'answernumbering')
      return { numbering: ['abc', 'ABCD', '123', 'none'].includes(numbering) ? numbering : 'abc', instructions: isYes(xml, 'showstandardinstruction', true), choices: answers }
    }
    case 'true_false': {
      const side = (word: string) => answers.findLast((answer) => answer.text.toLowerCase() === word)
      return { right: (side('true')?.fraction ?? 0) > 0 ? 'true' : 'false', feedback_true: side('true')?.feedback ?? '', feedback_false: side('false')?.feedback ?? '' }
    }
    case 'short_answer':
      return { case_sensitive: isYes(xml, 'usecase', false), answers }
    case 'numeric': {
      const units = all(child(xml, 'units'), 'unit').map((unit) => ({ name: said(unit, 'unit_name'), multiplier: Number(said(unit, 'multiplier')) }))
      if (units.length === 0) return { answers }
      return {
        answers,
        units,
        unit_mode: whole(xml, 'unitgradingtype', 0, 9) > 0 ? 'required' : 'optional',
        unit_input: ['1', '2'].includes(said(xml, 'showunits')) ? 'select' : 'text',
        unit_penalty: Math.min(1, Number(said(xml, 'unitpenalty'))),
      }
    }
    case 'essay': {
      const bytes = Number(said(xml, 'maxbytes'))
      const formats: Record<string, string> = { plain: 'plain', monospaced: 'monospaced', editorfilepicker: 'editor_files', noinline: 'none' }
      return {
        format: formats[said(xml, 'responseformat')] ?? 'editor',
        attachments: whole(xml, 'attachments', -1, 3),
        attachments_required: whole(xml, 'attachmentsrequired', 0, 3),
        // Only extensions such as ".pdf". Named groups of types, such as "document", mean nothing here.
        file_types: [...said(xml, 'filetypeslist').matchAll(/(?<![^\s,;])\.([a-z0-9]+)/gi)].map((found) => found[1]).join(', '),
        max_file_mb: bytes > 0 ? Math.min(1000, Math.ceil(bytes / 1_048_576)) : null,
        required: isYes(xml, 'responserequired', true),
        lines: whole(xml, 'responsefieldlines', 5, 40, 10),
        template: textOf(child(xml, 'responsetemplate')),
        grader_info: textOf(child(xml, 'graderinfo')),
      }
    }
    case 'matching':
      return { pairs: all(xml, 'subquestion').map((pair) => ({ stem: textOf(pair), answer: said(child(pair, 'answer'), 'text') })) }
    case 'gap_select':
      return { words: all(xml, 'selectoption').map((word) => ({ text: said(word, 'text'), group: Number(said(word, 'group') || 1) })) }
    case 'ordering':
      // The answers are numbered in their right order by "fraction".
      return { items: answers.toSorted((one, other) => one.fraction - other.fraction).map((answer) => ({ text: answer.text })) }
    case 'cloze': {
      // Files leave the mark out here: it is the sum of the marks of the gaps.
      const gaps = [...text.matchAll(/\{(\d*):[a-z_]+:/gi)].map((found) => Math.max(1, Number(found[1])))
      return !child(xml, 'defaultgrade') && gaps.length > 0 ? { default_mark: gaps.reduce((total, mark) => total + mark, 0) } : {}
    }
    case 'description':
      return {}
  }
}

// ---- Writing

const types: QuestionType[] = questionTypeKeys.filter((type) => type !== 'calculated')
const markdown = { format: 'markdown' }
const yes = (on: boolean) => (on ? '1' : '0')
const plain = (name: string, text: string) => tag(name, [tag('text', text)])
const rich = (name: string, text: string) => tag(name, [tag('text', text)], markdown)

function write(questions: Sent[]): string {
  const parts: string[] = []
  let category = ''
  for (const { form, category: path, tags, id_number } of questions) {
    const place = path ? writePath(path) : ''
    if (place !== category) parts.push(tag('question', [plain('category', place)], { type: 'category' }))
    category = place
    if (form.type === 'calculated') {
      parts.push(comment(`Left out, because this format has no such type: ${form.name}`))
      continue
    }
    const inside = [...common(form, id_number), ...own(form)]
    if (tags.length > 0)
      inside.push(
        tag(
          'tags',
          tags.map((one) => plain('tag', one)),
        ),
      )
    parts.push(tag('question', inside, { type: names[form.type === 'multiple_choice' ? 'single_choice' : form.type] }))
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n${tag('quiz', parts)}\n`
}

function common(form: QuestionForm, id_number: string | null): string[] {
  return [
    plain('name', form.name),
    rich('questiontext', form.text),
    rich('generalfeedback', form.general_feedback),
    tag('defaultgrade', String(form.default_mark)),
    tag('penalty', String('penalty' in form ? round(form.penalty / 100, 7) : 0)),
    tag('hidden', '0'),
    tag('idnumber', id_number ?? ''),
    ...('shuffle' in form ? [tag('shuffleanswers', String(form.shuffle))] : []),
    ...('combined' in form
      ? [
          rich('correctfeedback', form.combined.correct),
          rich('partiallycorrectfeedback', form.combined.partial),
          rich('incorrectfeedback', form.combined.incorrect),
          ...(form.show_count ? [tag('shownumcorrect')] : []),
        ]
      : []),
    ...('hints' in form
      ? form.hints.map((hint) => tag('hint', [tag('text', hint.text), ...(hint.count ? [tag('shownumcorrect')] : []), ...(hint.clear ? [tag('clearwrong')] : [])], markdown))
      : []),
  ]
}

const answersTo = (rows: { text: string; fraction: number; feedback?: string; tolerance?: number }[], format: string): string[] =>
  rows
    .filter((row) => row.text.trim() !== '')
    .map((row) =>
      tag('answer', [tag('text', row.text), rich('feedback', row.feedback ?? ''), ...(row.tolerance === undefined ? [] : [tag('tolerance', String(row.tolerance))])], {
        fraction: String(row.fraction),
        format,
      }),
    )
const words = 'moodle_auto_format'

/** What only this type has. */
function own(form: QuestionForm): string[] {
  switch (form.type) {
    case 'single_choice':
    case 'multiple_choice':
      return [
        tag('single', String(form.type === 'single_choice')),
        tag('answernumbering', form.numbering),
        tag('showstandardinstruction', yes(form.instructions)),
        ...answersTo(form.choices, 'markdown'),
      ]
    case 'true_false':
      return answersTo(
        (['true', 'false'] as const).map((side) => ({ text: side, fraction: form.right === side ? 100 : 0, feedback: form[`feedback_${side}`] })),
        words,
      )
    case 'short_answer':
      return [
        tag('usecase', yes(form.case_sensitive)),
        ...answersTo(
          form.answers.map(({ tolerance: _, ...answer }) => answer),
          words,
        ),
      ]
    case 'numeric': {
      const units = form.unit_mode === 'none' ? [] : form.units.filter((unit) => unit.name.trim() !== '')
      return [
        ...answersTo(form.answers, words),
        ...(units.length === 0
          ? []
          : [
              tag(
                'units',
                units.map((unit) => tag('unit', [tag('multiplier', String(unit.multiplier)), tag('unit_name', unit.name)])),
              ),
            ]),
        tag('unitgradingtype', yes(form.unit_mode === 'required')),
        tag('unitpenalty', String(form.unit_penalty)),
        tag('showunits', form.unit_mode === 'none' ? '3' : form.unit_input === 'select' ? '2' : '0'),
        tag('unitsleft', '0'),
      ]
    }
    case 'essay':
      return [
        tag('responseformat', { editor: 'editor', editor_files: 'editorfilepicker', plain: 'plain', monospaced: 'monospaced', none: 'noinline' }[form.format]),
        tag('responserequired', yes(form.required)),
        tag('responsefieldlines', String(form.lines)),
        tag('attachments', String(form.attachments)),
        tag('attachmentsrequired', String(form.attachments_required)),
        tag('maxbytes', String((form.max_file_mb ?? 0) * 1_048_576)),
        tag('filetypeslist', (form.file_types.match(/[a-z0-9]+/gi) ?? []).map((one) => `.${one}`).join(',')),
        rich('graderinfo', form.grader_info),
        rich('responsetemplate', form.template),
      ]
    case 'matching':
      return form.pairs.filter((pair) => pair.answer.trim() !== '').map((pair) => tag('subquestion', [tag('text', pair.stem), plain('answer', pair.answer)], markdown))
    case 'gap_select':
      return form.words.map((word) => tag('selectoption', [tag('text', word.text), tag('group', String(word.group))]))
    case 'ordering':
      return answersTo(
        form.items.map((item, index) => ({ text: item.text, fraction: index + 1 })),
        'markdown',
      )
    default:
      return []
  }
}

export const moodleXml: Format = { types, read, write }
