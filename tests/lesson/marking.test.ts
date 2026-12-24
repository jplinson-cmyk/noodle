import { describe, expect, test } from 'vitest'
import { mark, maxPoints, question } from '../../server/modules/lesson/marking.ts'
import { navigator } from '../../server/modules/lesson/navigator.ts'
import { type AnswerRow, type Given, newRow, type PageForm, type PageType, pageForm, showPercent, showSpan, withoutEmpty } from '../../shared/lesson.ts'

const page = (type: PageType, rows: Partial<AnswerRow>[], allows_several = false) => ({ type, allows_several, answers: rows.map(newRow) })

const words = page('short_answer', [
  { id: 'a', text: '*whale*', points: 2 },
  { id: 'b', text: '*', points: 0 },
])
const numbers = page('numeric', [
  { id: 'a', text: '4.5:5.5', points: 3 },
  { id: 'b', text: '7', points: 1 },
])
const pairs = page('matching', [
  { id: 'right', points: 4 },
  { id: 'wrong', points: 0 },
  { id: 'p', text: 'Cat', match: 'Meow' },
  { id: 'q', text: 'Dog', match: 'Bark' },
])

test.each<[string, typeof words, Given | null, number | undefined]>([
  ['words match without capitals', words, 'A Blue WHALE', 2],
  ['other words', words, 'shark', 0],
  ['no words', words, '  ', undefined],
  ['a list instead of words', words, ['whale'], undefined],
  ['a number in the range', numbers, '5,2', 3],
  ['a number at the edge', numbers, '5.5', 3],
  ['the other number', numbers, '7.0', 1],
  ['a wrong number', numbers, '6', 0],
  ['not a number', numbers, 'five', 0],
  ['right pairs', pairs, { p: 1, q: 0 }, 4],
  ['wrong pairs', pairs, { p: 0, q: 1 }, 0],
  ['half the pairs', pairs, { p: 1 }, undefined],
  ['a pair without a choice', pairs, { p: 1, q: null }, undefined],
  ['a pair out of range', pairs, { p: 1, q: 9 }, undefined],
  ['a content page', page('content', [{ id: 'a' }]), 'a', undefined],
])('marking: %s', (_, one, given, points) => {
  expect(mark(one, given, true)?.points).toBe(points)
  if (points !== undefined) expect(mark(one, given, false)?.points).toBe(points > 0 ? 1 : 0)
})

test('a question with several right answers', () => {
  const one = page(
    'choice',
    [
      { id: 'a', text: 'A', points: 2, jump: 'end' },
      { id: 'b', text: 'B', points: 1 },
      { id: 'c', text: 'C', points: 0, feedback: 'Not C', jump: 'previous' },
    ],
    true,
  )
  expect(mark(one, ['b', 'a'], true)).toMatchObject({ points: 2, jump: 'end', is_correct: true })
  expect(mark(one, ['a'], true)).toMatchObject({ points: 0, feedback: 'Something is still missing.' })
  // The same answer twice is not two right answers.
  expect(mark(one, ['a', 'a'], true)).toMatchObject({ points: 0, feedback: 'Something is still missing.' })
  expect(mark(one, ['a', 'b', 'c'], true)).toMatchObject({ points: 0, feedback: 'Not C', jump: 'previous' })
  expect(mark(one, [], true)).toBeNull()
  // Only one is allowed.
  expect(mark({ ...one, allows_several: false }, ['a', 'b'], true)).toBeNull()

  expect(JSON.stringify(question(one, 1))).not.toMatch(/points|feedback|jump/)
  expect(question(one, 1).choices).toHaveLength(3)
  expect(question(pairs, 1)).toEqual({
    choices: [
      { id: 'p', text: 'Cat' },
      { id: 'q', text: 'Dog' },
    ],
    several: false,
    options: ['Bark', 'Meow'],
  })
  expect(JSON.stringify([question(words, 1), question(numbers, 1)])).not.toMatch(/whale|4\.5/)
})

test('an answer key with many stars does not keep the server busy', () => {
  const hard = page('short_answer', [{ text: `${'*a'.repeat(200)}*b`, points: 1 }])
  const started = performance.now()
  expect(mark(hard, 'a'.repeat(500), true)?.points).toBe(0)
  expect(performance.now() - started).toBeLessThan(200)
  expect(mark(page('short_answer', [{ text: 'blue * whale', points: 1 }]), 'blue whale', true)?.points).toBe(0)
  expect(mark(page('short_answer', [{ text: 'a*b*a', points: 1 }]), 'aba', true)?.points).toBe(1)
})

test('without own points every right answer is worth one', () => {
  expect([maxPoints(pairs, true), maxPoints(pairs, false), maxPoints(page('essay', [{ points: 0 }]), false)]).toEqual([4, 1, 0])
})

describe('the navigator', () => {
  const make = (id: number, type: PageType, jump = 'next') => ({ id, title: String(id), ...page(type, [{ id: 'x', text: 'x', points: 1, jump }]) })
  const [intro, cluster, q1, q2, out, branch, q3, end, last] = [
    make(1, 'content'),
    make(2, 'cluster', 'unseen'),
    make(3, 'essay'),
    make(4, 'essay'),
    make(5, 'end_of_cluster'),
    make(6, 'content'),
    make(7, 'essay'),
    make(8, 'end_of_branch', '1'),
    make(9, 'content'),
  ] as const
  const pages = [intro, cluster, q1, q2, out, branch, q3, end, last]
  const go = (from: (typeof pages)[number], jump: string, seen: number[] = []) => navigator(pages, new Set(seen)).follow(from, jump)?.id ?? null

  test('into a cluster, around in it, and out when every question was seen', () => {
    expect(navigator(pages).first()?.id).toBe(1)
    expect([3, 4]).toContain(go(intro, 'next'))
    expect(go(intro, 'next', [3])).toBe(4)
    expect(go(q1, 'unseen')).toBe(4)
    expect(go(q1, 'unseen', [3, 4])).toBe(6)
    expect(go(q2, 'next')).toBe(6)
  })
  test('a branch goes back to its start', () => {
    expect(go(branch, 'unseen')).toBe(7)
    expect(go(q3, 'next')).toBe(1)
    expect(go(q3, 'unseen', [7])).toBe(1)
  })
  test('plain jumps', () => {
    expect([go(branch, 'previous'), go(intro, 'previous'), go(intro, '9'), go(q1, 'this'), go(branch, '999999')]).toEqual([4, 1, 9, 3, 7])
    expect([go(last, 'next'), go(intro, 'end')]).toEqual([null, null])
  })
  test('signposts in a circle end the lesson', () => {
    expect(navigator([make(1, 'end_of_branch', '2'), make(2, 'end_of_branch', '1')]).first()).toBeNull()
  })
})

describe('the form of a page', () => {
  const errors = (values: Partial<PageForm>) => {
    const { error } = pageForm.safeParse({ type: 'choice', title: 'Pick', body: 'Which one?', in_menu: true, allows_several: false, answers: [], ...values })
    return (error?.issues ?? []).map((issue) => issue.path.join('.'))
  }
  test('says what is missing, at its field', () => {
    expect(errors({ title: ' ' })).toContain('title')
    expect(errors({ body: ' ', answers: [newRow({ text: 'A' }), newRow()] })).toEqual(['body', 'answers', 'answers.1.text'])
    expect(errors({ type: 'numeric', answers: [newRow({ text: '9:3', points: 1 })] })).toEqual(['answers.0.text'])
    expect(errors({ type: 'numeric', answers: [newRow({ text: '3:9', points: 1 })] })).toEqual([])
    expect(errors({ type: 'content', body: null, answers: [newRow({ text: '' })] })).toEqual(['answers.0.text'])
    expect(errors({ type: 'matching', answers: [newRow({ points: 1 }), newRow(), newRow({ text: 'Cat' }), newRow({ text: 'Dog', match: 'Bark' })] })).toEqual(['answers.2.match'])
    const row = newRow({ text: 'A', points: 1 })
    expect(errors({ answers: [row, row] })).toEqual(['answers'])
    expect(errors({ answers: Array.from({ length: 11 }, () => newRow({ text: 'A', points: 1 })) })).toEqual(['answers'])
  })
  test('rows left empty go, but not too many', () => {
    const [yes, no, empty] = [newRow({ text: 'Yes' }), newRow({ text: 'No' }), newRow()]
    expect(withoutEmpty('choice', [yes, empty, no])).toEqual([yes, no])
    expect(withoutEmpty('choice', [yes, empty])).toEqual([yes, empty])
    expect(withoutEmpty('matching', [yes, empty])).toEqual([yes, empty])
  })
})

test('scores and times in words', () => {
  expect([showPercent(62.5), showPercent(null)]).toEqual(['62.50%', '-'])
  expect([showSpan(null), showSpan(0), showSpan(75), showSpan(3_600), showSpan(90_061)]).toEqual(['-', '0s', '1m 15s', '1h', '1d 1h'])
})
