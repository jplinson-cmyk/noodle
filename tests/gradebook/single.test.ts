import { beforeEach, expect, test } from 'vitest'
import * as gradebook from '../../server/core/gradebook.ts'
import type { Cells } from '../../shared/gradebook.ts'
import { type Class, empty, makeClass, queries, refused, type User, wrong } from './class.ts'

let c: Class
let exam: { id: number }
beforeEach(async () => {
  c = await makeClass()
  exam = await c.item({ title: 'Paper exam' })
})
type Of = { item?: { id: number }; student?: User; group?: number }
const side = ({ item, student, group }: Of) => ({ courseId: c.courseId, group: group ?? null, item: item?.id ?? null, student: student?.id ?? null })
const lines = async (of: Of, by = c.teacher) => (await c.as(by).single(side(of))).lines
const save = (of: Of, id: number, typed: Partial<Cells>, shown: Partial<Cells> = {}, by = c.teacher) =>
  c.as(by).saveSingle({ ...side(of), rows: [{ id, shown: { ...empty, ...shown }, typed: { ...empty, ...shown, ...typed } }] })
const fill = (of: Of, bulk: 'empty' | 'all', bulk_points: string) => c.as(c.teacher).fill({ ...side(of), bulk, bulk_points })

test('saves changes, and reports mistakes in their line', async () => {
  const assistant = await c.t.make.assistant(c.course)
  expect(await lines({})).toBeNull()
  expect((await lines({ item: exam }))?.map((line) => line.name)).toEqual(['Amina Zeller', 'Ben Adams'])
  const { id } = c.amina
  expect(await wrong(save({ item: exam }, id, { points: '101' }, {}, assistant))).toEqual({ [`${id}.points`]: 'Enter a mark from 0 to 100, with up to 2 decimals.' })
  expect(await save({ item: exam }, id, { points: '55.5', feedback: 'Fine', excluded: true }, {}, assistant)).toBe(1)
  expect(await c.grade(exam)).toMatchObject({ points: 55.5, feedback: 'Fine', excluded: true, graded_by: assistant.id })
  expect(await c.grade(exam, c.ben)).toBeUndefined()

  expect((await lines({ student: c.ben }))?.map((line) => line.name)).toEqual(['Paper exam'])
  expect(await save({ student: c.ben }, exam.id, { points: '20' })).toBe(1)
  expect(await c.grade(exam, c.ben)).toMatchObject({ points: 20 })
  // Nothing typed, nothing changed.
  expect(await save({ student: c.ben }, exam.id, {}, { points: '20' })).toBe(0)
})

test('all lines or none', async () => {
  const typed = (points: string) => ({ shown: empty, typed: { ...empty, points } })
  const rows = [
    { id: c.amina.id, ...typed('50') },
    { id: c.ben.id, ...typed('500') },
  ]
  expect(Object.keys(await wrong(c.as(c.teacher).saveSingle({ ...side({ item: exam }), rows })))).toEqual([`${c.ben.id}.points`])
  expect((await c.grade(exam))?.points ?? null).toBeNull()
})

test('does not overwrite what somebody else just saved', async () => {
  const { id } = c.amina
  await c.mark(exam, 80)
  const message = 'Somebody else changed this grade to 80.00. Save again to use yours.'
  expect(await wrong(save({ item: exam }, id, { points: '50' }))).toEqual({ [`${id}.points`]: message })
  expect(await c.grade(exam)).toMatchObject({ points: 80 })
  // The screen shows the new grade by now.
  expect(await save({ item: exam }, id, { points: '50' }, { points: '80' })).toBe(1)
  expect(await c.grade(exam)).toMatchObject({ points: 50 })

  // At the same moment: one of the two is told.
  const answers = await Promise.allSettled(['60', '70'].map((points) => save({ item: exam }, id, { points }, { points: '50' })))
  expect(answers.map((answer) => answer.status).sort()).toEqual(['fulfilled', 'rejected'])
})

test('a change that comes after the item was locked is not lost without a word', async () => {
  await c.as(c.teacher).lock({ courseId: c.courseId, key: `item-${exam.id}`, on: true })
  const { id } = c.amina
  expect(await wrong(save({ item: exam }, id, { points: '50' }))).toEqual({ [`${id}.points`]: 'This item is locked now, so your change was not saved.' })
  expect((await c.grade(exam))?.points ?? null).toBeNull()
})

test('filling leaves alone what somebody marked or locked at that moment, and does not count it', async () => {
  const cher = await c.t.make.student(c.course, { name: 'Cher' })
  const lock = async () => gradebook.flag(await c.t.ctxOf(c.teacher), await c.find(exam.id), c.amina.id, { locked: true })
  const filled = await c.meanwhile(
    exam,
    () => fill({ item: exam }, 'empty', '10'),
    async () => {
      await lock()
      await c.automatic(exam, 90, c.ben)
    },
  )
  expect(filled).toBe(1)
  expect([(await c.grade(exam))?.points, (await c.grade(exam, c.ben))?.points, (await c.grade(exam, cher))?.points]).toEqual([null, 90, 10])
})

test('hides, locks and fills the grades of one student', async () => {
  const small = await c.item({ title: 'Quick test', max_points: 10 })
  const scale = await c.t.make.scale({ course_id: c.courseId, name: 'Effort', words: ['Poor', 'Great'] })
  const effort = await c.item({ title: 'Class work', type: 'scale', scale_id: scale.id, max_points: 2 })
  const of = { student: c.amina }
  await save(of, exam.id, { points: '70', hidden: true, locked: true })
  expect(await c.grade(exam)).toMatchObject({ points: 70, is_hidden: true, locked: true })

  // A value that does not fit every item changes nothing. The locked grade and the scale stay out of it.
  expect(await wrong(fill(of, 'all', '11'))).toEqual({ bulk_points: 'Quick test: Enter a mark from 0 to 10, with up to 2 decimals.' })
  expect(await fill(of, 'all', '7')).toBe(1)
  expect([(await c.grade(exam))?.points, (await c.grade(small))?.points, await c.grade(effort)]).toEqual([70, 7, undefined])

  await save(of, exam.id, { locked: false }, { points: '70', hidden: true, locked: true })
  expect(await c.grade(exam)).toMatchObject({ points: 70, locked: false, is_hidden: true })
  expect((await lines(of))?.find((line) => line.id === effort.id)).toMatchObject({ name: 'Class work', scale: 'Effort', words: ['Poor', 'Great'], isOpen: true })
})

test('every item that does not take the value is named', async () => {
  const small = await c.item({ title: 'Quick test', max_points: 10 })
  await c.item({ title: 'Oral test', max_points: 20 })
  const { bulk_points } = await wrong(fill({ student: c.amina }, 'empty', '30'))
  expect(bulk_points).toBe('Quick test: Enter a mark from 0 to 10, with up to 2 decimals.\nOral test: Enter a mark from 0 to 20, with up to 2 decimals.')
  expect(await c.grade(small)).toBeUndefined()
  expect(await wrong(fill({ student: c.amina }, 'empty', ' '))).toEqual({ bulk_points: 'Enter a grade.' })
})

test('nothing when the chosen group leaves the student out', async () => {
  await c.t.db.updateTable('courses').set({ group_mode: 'visible' }).execute()
  const group = await c.t.make.groupOf(c.course, [c.ben])
  expect(await lines({ student: c.amina, group: group.id })).toEqual([])
  expect(await lines({ item: exam, group: group.id })).toHaveLength(1)
  await refused(lines({ item: exam, group: 999_999 }), 404)
  // Somebody outside the group is not changed through it.
  await save({ item: exam, group: group.id }, c.amina.id, { points: '50' })
  expect(await c.grade(exam)).toBeUndefined()
})

test('fills empty grades, and clearing an override brings the mark of the quiz back', async () => {
  const { item: quiz } = await c.graded('quiz')
  await c.automatic(quiz, 70)
  expect(await fill({ item: quiz }, 'empty', '10')).toBe(1)
  expect([(await c.grade(quiz))?.points, (await c.grade(quiz, c.ben))?.points]).toEqual([70, 10])

  expect(await fill({ item: quiz }, 'all', '20')).toBe(2)
  expect(await c.grade(quiz)).toMatchObject({ points: 20, overridden: true })
  expect((await lines({ item: quiz }))?.[0]).toMatchObject({ isOverridden: true, canClear: true })
  await c.as(c.teacher).useActivityMark({ courseId: c.courseId, itemId: quiz.id, studentId: c.amina.id })
  const grade = await c.grade(quiz)
  expect(grade).toMatchObject({ overridden: false })
  expect(grade?.points).not.toBe(20)
})

test('the page asks as many questions for a big class and for many items', async () => {
  const byItem = () => queries(() => lines({ item: exam }))
  await byItem()
  const start = await byItem()
  for (let number = 0; number < 10; number++) await c.t.make.student(c.course)
  expect(await byItem()).toBe(start)
  const byStudent = () => queries(() => lines({ student: c.amina }))
  await byStudent()
  const before = await byStudent()
  for (let number = 0; number < 10; number++) await c.item()
  expect(await byStudent()).toBe(before)

  // An assistant with a group of their own reaches the same student in one activity and not in another.
  const { assistant, student, otherGroup } = await c.t.everybody(c.course)
  const seen = () => lines({ student }, assistant)
  const quizzes = async (count: number) => {
    for (let number = 0; number < count; number++) await c.graded('quiz', { group_mode: 'separate' })
  }
  await quizzes(2)
  await seen()
  const [few, items] = [await queries(seen), (await seen())?.length ?? 0]
  await quizzes(10)
  expect([await queries(seen), (await seen())?.length]).toEqual([few, items + 10])
  const grouping = await c.t.make.grouping({ course_id: c.courseId })
  await c.t.db.insertInto('grouping_groups').values({ grouping_id: grouping.id, group_id: otherGroup.id }).execute()
  await c.graded('quiz', { group_mode: 'separate', grouping_id: grouping.id, title: 'Of the others' })
  expect((await seen())?.map((line) => line.name)).not.toContain('Of the others')
  expect((await lines({ student }))?.map((line) => line.name)).toContain('Of the others')
})
