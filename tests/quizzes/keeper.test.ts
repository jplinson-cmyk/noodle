import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Question, Response } from '../../shared/questions.ts'
import { inWords, Keeper } from '../../web/modules/quizzes/keeper.ts'

/** The part of localStorage that is used, with its keys as its own properties. */
class Shelf {
  [key: string]: unknown
  getItem(key: string) {
    return this[key] ?? null
  }
  setItem(key: string, value: string) {
    this[key] = value
  }
  removeItem(key: string) {
    delete this[key]
  }
}

const question: Question = { type: 'short_answer', prompt: 'Who?' }
const of = (id: number, stamp = '') => ({ id, number: String(id), stamp, question })
const refusal = (status: number, message: string) => Object.assign(new Error(message), { status })

/** A site with one attempt. It takes an answer only from a window that knows what was saved last. */
function site() {
  const saved = new Map<number, string>()
  const asked: string[] = []
  let answers = true
  let loses = false
  const save = async (id: number, response: Response | null, stamp: string) => {
    const text = response?.text ?? ''
    asked.push(`${id} ${text}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
    if (!answers) throw new Error('No connection')
    const now = saved.get(id) ?? ''
    if (text !== now && stamp !== now) throw refusal(409, 'This answer was changed in another window.')
    if (text === 'too long') throw refusal(400, 'Use fewer characters.')
    if (text === 'too late') throw refusal(403, 'This attempt has ended.')
    saved.set(id, text)
    if (loses) throw new Error('The connection broke before the answer came')
    return text
  }
  return { saved, asked, save, offline: (yes: boolean) => (answers = !yes), losing: (yes: boolean) => (loses = yes) }
}

let shelf: Storage
beforeEach(() => {
  vi.useFakeTimers()
  shelf = new Shelf() as unknown as Storage
})
afterEach(() => void vi.useRealTimers())

test('what is typed goes when somebody stops typing, and only the last of it', async () => {
  const { saved, asked, save } = site()
  const keeper = new Keeper(1, save, shelf)
  keeper.change(of(7), { text: 'P' }, 500)
  await vi.advanceTimersByTimeAsync(300)
  keeper.change(of(7), { text: 'Pa' }, 500)
  await vi.advanceTimersByTimeAsync(499)
  expect(asked).toEqual([])
  expect(Object.keys(shelf)).toEqual(['noodle.attempt.1.7'])
  await vi.advanceTimersByTimeAsync(200)
  expect(asked).toEqual(['7 Pa'])
  expect(saved.get(7)).toBe('Pa')
  expect(keeper.unsaved).toEqual([])
  expect(Object.keys(shelf)).toEqual([])
  // The page still has the answer with the old stamp, until it hears of the new one.
  expect(keeper.now({ id: 7, stamp: 'Pa' })?.response).toEqual({ text: 'Pa' })
  expect(keeper.now({ id: 7, stamp: 'something else' })).toBeNull()
})

test('what changes while a request is on its way goes after it', async () => {
  const { saved, asked, save } = site()
  const keeper = new Keeper(1, save, shelf)
  keeper.change(of(7), { text: 'A' })
  await vi.advanceTimersByTimeAsync(50)
  keeper.change(of(7), { text: 'B' })
  keeper.change(of(8), { text: 'C' })
  await vi.advanceTimersByTimeAsync(400)
  expect(asked).toEqual(['7 A', '7 B', '8 C'])
  expect([...saved]).toEqual([
    [7, 'B'],
    [8, 'C'],
  ])
})

test('without a connection it goes on trying, and flush says that not everything is there', async () => {
  const { saved, save, offline } = site()
  const keeper = new Keeper(1, save, shelf)
  offline(true)
  keeper.change(of(7), { text: 'A' }, 500)
  const flushed = keeper.flush()
  await vi.advanceTimersByTimeAsync(100)
  expect(await flushed).toBe(false)
  expect(keeper.stuck).toBe(true)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(saved.size).toBe(0)
  offline(false)
  await vi.advanceTimersByTimeAsync(6000)
  expect(saved.get(7)).toBe('A')
  expect(keeper.stuck).toBe(false)
})

test('an answer that arrived while its reply was lost is not taken for that of another window', async () => {
  const { saved, asked, save, losing } = site()
  const keeper = new Keeper(1, save, shelf)
  losing(true)
  keeper.change(of(7), { text: 'A' })
  await vi.advanceTimersByTimeAsync(200)
  expect(saved.get(7)).toBe('A')
  keeper.change(of(7), { text: 'B' })
  losing(false)
  await vi.advanceTimersByTimeAsync(500)
  expect(asked).toEqual(['7 A', '7 A', '7 B'])
  expect(saved.get(7)).toBe('B')
})

test('a page that is loaded again brings what had not arrived', async () => {
  const { saved, save, offline } = site()
  offline(true)
  new Keeper(1, save, shelf).change(of(7), { text: 'A' })
  await vi.advanceTimersByTimeAsync(200)
  vi.clearAllTimers()

  offline(false)
  const other = new Keeper(2, save, shelf)
  expect(other.unsaved).toEqual([])
  const again = new Keeper(1, save, shelf)
  expect(again.now(of(7))?.response).toEqual({ text: 'A' })
  again.again()
  await vi.advanceTimersByTimeAsync(300)
  expect(saved.get(7)).toBe('A')
  expect(Object.keys(shelf)).toEqual([])
})

test('two windows: nothing is overwritten until somebody chooses', async () => {
  const { saved, asked, save } = site()
  saved.set(7, 'theirs')
  const keeper = new Keeper(1, save, shelf)
  keeper.change(of(7), { text: 'mine' })
  await vi.advanceTimersByTimeAsync(200)
  expect(keeper.unsaved[0]?.[1].refused?.why).toBe('elsewhere')
  expect(saved.get(7)).toBe('theirs')

  // Typing on does not choose.
  keeper.change(of(7), { text: 'mine too' })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(asked).toEqual(['7 mine'])
  expect(await keeper.flush()).toBe(false)

  keeper.insist(7, 'theirs')
  await vi.advanceTimersByTimeAsync(200)
  expect(saved.get(7)).toBe('mine too')

  keeper.change(of(7, 'mine too'), { text: 'more' })
  keeper.forget(7)
  await vi.advanceTimersByTimeAsync(200)
  expect(saved.get(7)).toBe('mine too')
  expect(Object.keys(shelf)).toEqual([])
})

test('an answer that cannot be read waits for a better one, one that came too late stays to be read', async () => {
  const { saved, save } = site()
  const keeper = new Keeper(1, save, shelf)
  keeper.change(of(7), { text: 'too long' })
  keeper.change(of(8), { text: 'too late' })
  const flushed = keeper.flush()
  await vi.advanceTimersByTimeAsync(300)
  expect(await flushed).toBe(false)
  expect(keeper.unsaved.map(([, { name, words, refused }]) => [name, words, refused])).toEqual([
    ['Question 7', 'too long', { why: 'wrong', message: 'Use fewer characters.' }],
    ['Question 8', 'too late', { why: 'over', message: 'This attempt has ended.' }],
  ])
  keeper.change(of(7), { text: 'short' })
  await vi.advanceTimersByTimeAsync(200)
  expect(saved.get(7)).toBe('short')
  expect(Object.keys(shelf)).toEqual(['noodle.attempt.1.8'])
})

test('answers in words', () => {
  const list = (...words: string[]) => words.map((text, index) => ({ id: String(index), text }))
  const ask = (rest: Partial<Question>): Question => ({ type: 'cloze', prompt: '', ...rest })
  expect(inWords(ask({ options: list('Red', 'Blue') }), { selected: ['1', '0'] })).toBe('Blue, Red')
  expect(inWords(ask({ stems: list('Cat'), options: list('Milk', 'Hay') }), { pairs: { 0: '1' } })).toBe('Cat: Hay')
  expect(inWords(ask({ items: list('One', 'Two') }), { order: ['1', '0'] })).toBe('Two, One')
  expect(
    inWords(
      ask({
        gaps: [
          { id: '1', kind: 'checks', options: list('a', 'b') },
          { id: '2', kind: 'text' },
        ],
      }),
      { gaps: { 1: ['0', '1'], 2: 'word' } },
    ),
  ).toBe('1: a + b, 2: word')
  expect(inWords(question, { text: '3', unit: 'm' })).toBe('3, m')
  expect(inWords(question, null)).toBe('')
})
