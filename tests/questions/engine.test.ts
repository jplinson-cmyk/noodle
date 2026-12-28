import { describe, expect, test } from 'vitest'
import { parseCloze } from '../../server/modules/questions/cloze.ts'
import { check, cleanResponse, fraction, describe as inWords, type Key, mark, points, review, rightResponse, snapshot } from '../../server/modules/questions/engine.ts'
import { toForm, toVersion } from '../../server/modules/questions/fields.ts'
import { evaluate } from '../../server/modules/questions/formula.ts'
import type { Question, QuestionType, Response, Show } from '../../shared/questions.ts'
import { blankForm, questionForm } from '../../shared/questions-form.ts'
import { type Fields, type FormName, formNames, forms, versionNamed, versionOf } from './scene.ts'

const one = { correct: ['a1'], explanation: 'Why' }
const two = { correct: ['a1', 'a2'] }
const text = { accepted: ['Paris', 'City of Light'] }
const pi = { value: 3.14, tolerance: 0.01 }

test.each<[string, number | null, QuestionType, Key | null, Response | null]>([
  ['single right', 2.5, 'single_choice', one, { selected: ['a1'] }],
  ['single wrong', 0, 'single_choice', one, { selected: ['a2'] }],
  ['single right and wrong together', 0, 'single_choice', one, { selected: ['a1', 'a2'] }],
  ['multiple exact, any order', 2.5, 'multiple_choice', two, { selected: ['a2', 'a1'] }],
  ['multiple repeated option', 2.5, 'multiple_choice', two, { selected: ['a1', 'a2', 'a1'] }],
  ['multiple only some', 0, 'multiple_choice', two, { selected: ['a1'] }],
  ['multiple one too many', 0, 'multiple_choice', two, { selected: ['a1', 'a2', 'a3'] }],
  ['multiple, junk instead of ids', 0, 'multiple_choice', two, { selected: [['a1'], 7] as never }],
  ['text ignores case and spaces', 2.5, 'short_answer', text, { text: '  city  OF\tlight ' }],
  ['text accented capitals', 2.5, 'short_answer', { accepted: ['Élan'] }, { text: 'élan' }],
  ['text wrong', 0, 'short_answer', text, { text: 'Lyon' }],
  ['number exact', 2.5, 'numeric', pi, { text: '3.14' }],
  ['number at the upper edge', 2.5, 'numeric', pi, { text: '3.15' }],
  ['number at the lower edge', 2.5, 'numeric', pi, { text: ' 3.13 ' }],
  ['number outside', 0, 'numeric', pi, { text: '3.151' }],
  ['number zero is an answer', 2.5, 'numeric', { value: 0, tolerance: 0 }, { text: '0' }],
  ['number with no tolerance', 0, 'numeric', { value: 5, tolerance: 0 }, { text: '5.0001' }],
  ['number, not a number', 0, 'numeric', pi, { text: 'three' }],
  ['number, infinite', 0, 'numeric', pi, { text: '1e999' }],
  ['essay needs a person', null, 'essay', { explanation: null }, { text: 'Because of the tilt.' }],
  ['essay left blank', 0, 'essay', null, { text: '  \n' }],
  ['unanswered', 0, 'essay', null, null],
  ['unanswered choice', 0, 'single_choice', one, { selected: [] }],
  ['a missing key needs a person', null, 'single_choice', null, { selected: ['a1'] }],
])('marks an answer: %s', (_, expected, type, key, response) => {
  expect(mark({ type, options: [] }, key, 2.5, response)).toBe(expected)
})

const every = (on: boolean): Show => ({ correct: on, specific: on, general: on, answer: on })

describe.each(formNames)('%s', (name) => {
  const [type, fields] = forms[name]

  test('the editor shows again what was saved', () => {
    const version = versionNamed(name)
    const loaded = toForm(version)
    expect(loaded).toMatchObject({ type, ...fields })
    // Saving it again unchanged gives the same question.
    expect(toVersion(questionForm.parse(loaded))).toEqual(version)
  })

  test('the right answer earns everything and an empty one nothing', () => {
    const { question, answer_key: key } = snapshot(versionNamed(name), true)
    // As a student would send it.
    const response = cleanResponse(question, rightResponse(question, key))
    expect(fraction(question, key, response)).toBe(type === 'essay' || type === 'description' ? 0 : 1)
    expect(fraction(question, key, null)).toBe(0)
  })

  test('a review tells only what may be shown', () => {
    const { question, answer_key: key } = snapshot({ ...versionNamed(name), general_feedback: 'GENERAL' })
    const right = rightResponse(question, key)
    expect(review(question, key, right, every(false))).toMatchObject({ correct: null, rightOptions: [], rightAnswer: '', feedback: [] })
    expect(review(question, key, right, every(true)).feedback.includes('GENERAL')).toBe(type !== 'description')
  })
})

test.each<[string, FormName, Response, number]>([
  ['single, half right choice', 'single choice', { selected: ['bb'] }, 0.5],
  ['multiple, one of two', 'multiple choice', { selected: ['aa'] }, 0.5],
  ['multiple, right and wrong', 'multiple choice', { selected: ['aa', 'cc'] }, 0],
  ['multiple, never below zero', 'multiple choice', { selected: ['cc'] }, 0],
  ['short, first match wins', 'short answer', { text: 'Paris' }, 1],
  ['short, wildcard', 'short answer', { text: 'Parma' }, 0.5],
  ['short, wrong capitals', 'short answer', { text: 'paris' }, 0],
  ['numerical, other unit', 'numerical', { text: '1', unit: 'm' }, 1],
  ['numerical, no unit costs a tenth', 'numerical', { text: '100', unit: '' }, 0.9],
  ['numerical, too far off', 'numerical', { text: '102', unit: 'cm' }, 0],
  ['matching, half', 'matching', { pairs: { Dog: 'Barks', Cat: 'Neighs' } }, 0.5],
  ['embedded, only the double gap', 'embedded answers', { gaps: { 2: '3.15' } }, 0.4],
  ['embedded, half of a gap', 'embedded answers', { gaps: { 1: 'lyon' } }, 0.1],
])('part of the answer earns part of the mark: %s', (_, name, given, share) => {
  const { question, answer_key: key } = snapshot(versionNamed(name))
  // Ids come from the words, so the test can write words.
  const id = (list: Question['stems'], text: string) => list?.find((one) => one.text === text)?.id ?? ''
  const response = given.pairs
    ? { pairs: Object.fromEntries(Object.entries(given.pairs).map(([stem, answer]) => [id(question.stems, stem), id(question.options, answer)])) }
    : given
  expect(fraction(question, key, response)).toBeCloseTo(share, 4)
})

const choice = (id: string, percent: number) => ({ id, text: `Choice ${id}`, fraction: percent, feedback: '' })
const answer = { text: 'x', fraction: 50, feedback: '', tolerance: 0 }

test.each<[string, QuestionType, Fields, string]>([
  ['one choice', 'single_choice', { choices: [choice('a', 100)] }, 'Write at least two choices.'],
  ['no full choice', 'single_choice', { choices: [choice('a', 50), choice('b', 0)] }, 'One choice must be worth 100%.'],
  ['does not add up', 'multiple_choice', { choices: [choice('a', 50), choice('b', 25)] }, 'must add up to 100%. Now they add up to 75%.'],
  ['no full answer', 'short_answer', { answers: [answer] }, 'One answer must be worth 100%.'],
  ['too few pairs', 'matching', { pairs: [{ stem: 'Dog', answer: 'Barks' }] }, 'Write at least two items'],
  ['missing word', 'gap_select', { text: 'The [[4]].', words: [{ text: 'dog', group: 1 }] }, 'word 4 is empty'],
  ['no gap', 'cloze', { text: 'Nothing here' }, 'Write at least one gap'],
  ['gap without a right answer', 'cloze', { text: '{1:SA:Paris}' }, 'has no right answer'],
  ['unknown gap', 'cloze', { text: '{1:MAGIC:=Paris}' }, 'unknown type'],
  ['no text and no files', 'essay', { format: 'none' }, 'allow at least one'],
  ['more files needed than allowed', 'essay', { attachments: 1, attachments_required: 2 }, 'cannot require more files'],
  ['two items', 'ordering', { items: [{ text: 'a' }, { text: 'b' }] }, 'Write at least three items.'],
  ['wildcard without numbers', 'calculated', { text: '{a}', answers: [{ ...answer, text: '{a}', fraction: 100 }] }, 'Set the numbers for {a}.'],
  [
    'no number between the limits',
    'calculated',
    { answers: [{ ...answer, text: '{a}', fraction: 100 }], wildcards: [{ name: 'a', min: 0.5, max: 0.9, decimals: 0 }] },
    'No number with 0 decimal places',
  ],
  ['unknown function', 'calculated', { answers: [{ ...answer, text: 'system(1)', fraction: 100 }] }, 'something unknown'],
])('a question that cannot be answered is refused: %s', (_, type, fields, message) => {
  expect(() => versionOf(type, fields)).toThrow(message)
})

test.each<[string, QuestionType, Fields, string, string]>([
  ['no name', 'short_answer', { name: ' ' }, 'name', 'Give the question a name. Only staff see it.'],
  ['no text', 'short_answer', { text: ' ' }, 'text', 'Write the question.'],
  ['no mark', 'short_answer', { default_mark: 0 }, 'default_mark', 'The mark must be more than 0.'],
  ['an unknown grade', 'single_choice', { choices: [choice('a', 99)] }, 'choices.0.fraction', 'Choose a grade from the list.'],
  ['words instead of a number', 'numeric', { answers: [{ ...answer, text: 'three' }] }, 'answers.0.text', 'Enter a number.'],
  ['a number in another base', 'numeric', { answers: [{ ...answer, text: '0x10' }] }, 'answers.0.text', 'Enter a number.'],
  ['an empty-looking number', 'numeric', { answers: [{ ...answer, text: '1_000' }] }, 'answers.0.text', 'Enter a number.'],
  [
    'the same unit twice',
    'numeric',
    {
      units: [
        { name: 'm', multiplier: 1 },
        { name: ' m', multiplier: 2 },
      ],
    },
    'units.1.name',
    'Two units have the same name.',
  ],
  ['limits the wrong way round', 'calculated', { wildcards: [{ name: 'a', min: 2, max: 1, decimals: 0 }] }, 'wildcards.0.max', 'The highest value cannot be below the lowest.'],
  ['an item without an answer', 'matching', { pairs: [{ stem: 'Dog', answer: '' }] }, 'pairs.0.answer', 'Write the answer that belongs to this item.'],
  ['the same item twice', 'ordering', { items: [{ text: 'a' }, { text: 'a ' }] }, 'items.1.text', 'Two items have the same text.'],
])('the form says which field is wrong: %s', (_, type, fields, path, message) => {
  const { error } = questionForm.safeParse({ ...blankForm(type), name: 'A', text: 'B', ...fields })
  expect(error?.issues.map((issue) => [issue.path.join('.'), issue.message])).toEqual([[path, message]])
})

test('gaps and keys never give the answer away', () => {
  for (const name of ['select missing words', 'embedded answers', 'matching', 'ordering', 'single choice', 'calculated'] as const) {
    const shown = JSON.stringify(snapshot(versionNamed(name)).question)
    for (const secret of ['fraction', 'feedback', 'correct', 'SHORTANSWER', '%50%', 'pairs', '"order"', 'answers', 'values', 'shuffle']) expect(shown, name).not.toContain(secret)
  }
})

test('the words of a gap are mixed whatever the quiz says', () => {
  const words = Array.from({ length: 12 }, (_, index) => ({ text: `word${index + 1}`, group: 1 }))
  const { question } = snapshot(versionOf('gap_select', { text: 'The [[1]] sat on the [[2]].', words, shuffle: false }))
  const written = words.map((word) => word.text)
  expect(question.gaps).toHaveLength(2)
  // In writing order the place of a word is the number of its gap. Twelve words land in that order once in 479 million tries.
  for (const gap of question.gaps ?? []) {
    const shown = gap.options?.map((option) => option.text) ?? []
    expect(shown).not.toEqual(written)
    expect(shown.toSorted()).toEqual(written.toSorted())
  }
})

test('embedded answers allow escaped characters', () => {
  const parsed = parseCloze('Write {1:MC:=\\} or \\~#a \\# sign~no}')
  expect(parsed.prompt).toBe('Write [[1]]')
  expect(parsed.gaps[0]?.options?.map((option) => option.text)).toEqual(['} or ~', 'no'])
  expect(parsed.keys['1']?.feedback).toEqual({ o1: 'a # sign' })
})

test('the limits of a changing number can be drawn', () => {
  // 1.1 * 100 is 110.00000000000001 in floats.
  const version = versionOf('calculated', { text: '{a}', answers: [{ ...answer, text: '{a}', fraction: 100 }], wildcards: [{ name: 'a', min: 1.1, max: 1.1, decimals: 2 }] })
  expect(snapshot(version).question.prompt).toBe('1.1')
})

test('formulas calculate and run nothing else', () => {
  expect(evaluate('2 + 3 * {x}', { x: 4 })).toBe(14)
  expect(evaluate('-(2^3) + sqrt(4)', {})).toBeCloseTo(-6, 4)
  for (const formula of ['1/0', 'phpinfo()', '`ls`', '{missing}', '2 +', 'constructor(1)', 'process.exit()']) expect(() => evaluate(formula, {}), formula).toThrow()
})

test('tries cost marks, and a last answer that was never checked counts as one more', () => {
  const { question, answer_key: key } = snapshot(
    versionOf('short_answer', { answers: [{ ...answer, text: 'Paris', fraction: 100 }], penalty: 25, hints: [{ text: 'P…', clear: false, count: false }] }),
  )
  const first = check(question, key, { text: 'Lyon' }, [], 'adaptive')
  expect(first).toMatchObject({ fraction: 0, done: false })
  const answered = { question, answer_key: key, tries: first?.tries, response: { text: 'Paris' }, max_points: 4 }
  expect(points(answered, 'adaptive')).toBe(3)
  expect(points(answered, 'adaptive_no_penalty')).toBe(4)
  expect(points(answered, 'deferred')).toBe(4)
  // The same answer again costs nothing. Interactive counts it, and one hint allows two tries.
  expect(check(question, key, { text: 'Lyon' }, first?.tries ?? [], 'adaptive')).toBeNull()
  expect(check(question, key, { text: 'Lyon' }, first?.tries ?? [], 'interactive')).toMatchObject({ done: true })
})

test('what the question never offered is dropped, and too much is said', () => {
  const { question } = snapshot(versionNamed('multiple choice'))
  expect(cleanResponse(question, { selected: ['aa', 'zz'] })).toEqual({ selected: ['aa'] })
  expect(cleanResponse(question, { selected: ['zz'], text: 'Mars' })).toBeNull()
  expect(inWords(question, { selected: ['aa', 'bb'] })).toBe('Mars; Venus')

  const number = snapshot(versionNamed('numerical')).question
  expect(cleanResponse(number, { text: '3', unit: 'mile' })).toEqual({ text: '3', unit: '' })
  expect(() => cleanResponse(number, { text: 'three' })).toThrow('Enter a number, such as 3.14.')

  const essay = snapshot(versionNamed('essay')).question
  // The starting text is not an answer.
  expect(cleanResponse(essay, { text: ' Start here\n' })).toBeNull()
  expect(() => cleanResponse(essay, { text: 'a'.repeat(50_001) })).toThrow('Use 50,000 characters or fewer.')
})
