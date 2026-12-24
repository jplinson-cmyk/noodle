import { beforeEach, expect, test } from 'vitest'
import type { CategoryForm } from '../../shared/gradebook.ts'
import { type Class, category, item, makeClass, queries, wrong } from './class.ts'

let c: Class
let exam: { id: number }
let courseId: number
beforeEach(async () => {
  c = await makeClass()
  courseId = c.courseId
  exam = await c.item({ title: 'Paper exam' })
})
const api = () => c.as(c.teacher)
const saveCategory = (categoryId: number | null, given: Partial<CategoryForm>) => api().saveCategory({ courseId, categoryId, form: { ...category, ...given } })
const rows = async () => (await api().setup({ courseId })).rows
const row = async (key: string) => (await rows()).find((one) => one.key === key)
const idOf = async (name: string) => (await c.t.db.selectFrom('grade_categories').select('id').where('name', '=', name).executeTakeFirstOrThrow()).id

test('a tree with weights', async () => {
  const { item: quiz } = await c.graded('quiz', { title: 'Week one quiz' })
  await saveCategory(null, { name: 'Homework', aggregation: 'mean', weight: 40 })
  const homework = await idOf('Homework')
  await api().moveTo({ courseId, keys: [`item-${quiz.id}`], moveTo: homework })
  expect((await c.find(quiz.id)).category_id).toBe(homework)
  expect((await rows()).map((one) => [one.kind, one.title, one.depth]).sort()).toEqual(
    [
      ['category', 'Homework', 0],
      ['item', 'Week one quiz', 1],
      ['total', 'Homework total', 1],
      ['item', 'Paper exam', 0],
      ['total', 'Course total', 0],
    ].sort(),
  )

  await api().saveWeights({ courseId, weights: { [`item-${exam.id}`]: 25 } })
  // 25 of the 25 + 40 that are typed.
  expect(await row(`item-${exam.id}`)).toMatchObject({ weight: 25, takesWeight: true, maximum: '100.00', computed: expect.closeTo(38.46, 2) })
  // A mean gives every item the same, so there is nothing to type.
  expect(await row(`item-${quiz.id}`)).toMatchObject({ takesWeight: false, computed: null })
  await expect(api().saveWeights({ courseId, weights: { [`item-${exam.id}`]: -1 } })).rejects.toThrow('Enter 0 or more.')
  await api().saveWeights({ courseId, weights: { [`item-${exam.id}`]: null, 'item-999999': 5 } })
  expect(await row(`item-${exam.id}`)).toMatchObject({ weight: null })

  const step = (by: 1 | -1) => api().step({ courseId, key: `category-${homework}`, by })
  const order = async () => (await rows()).map((one) => one.title)
  const [first, last] = [
    ['Homework', 'Week one quiz', 'Homework total', 'Paper exam', 'Course total'],
    ['Paper exam', 'Homework', 'Week one quiz', 'Homework total', 'Course total'],
  ]
  await step(1)
  expect(await order()).toEqual(last)
  // It cannot go further.
  await step(1)
  expect(await order()).toEqual(last)
  await step(-1)
  expect(await order()).toEqual(first)

  await saveCategory(0, { isTotal: true, aggregation: 'weighted_mean' })
  expect((await api().category({ courseId, categoryId: 0 })).form).toMatchObject({ isTotal: true, aggregation: 'weighted_mean' })

  await api().deleteCategory({ courseId, categoryId: homework })
  expect((await c.find(quiz.id)).category_id).toBeNull()
  await expect(api().deleteCategory({ courseId, categoryId: 0 })).rejects.toThrow()
})

test('a category does not go inside itself', async () => {
  await saveCategory(null, { name: 'Outer' })
  const outer = await idOf('Outer')
  await saveCategory(null, { name: 'Inner', parent_id: outer })
  const inner = await idOf('Inner')
  const message = 'A category cannot go inside itself.'
  for (const parent_id of [outer, inner]) expect(await wrong(saveCategory(outer, { name: 'Outer', parent_id }))).toEqual({ parent_id: message })
  for (const moveTo of [outer, inner]) expect(await wrong(api().moveTo({ courseId, keys: [`category-${outer}`], moveTo }))).toEqual({ moveTo: message })
  expect(await wrong(api().moveTo({ courseId, keys: [], moveTo: outer }))).toEqual({ moveTo: 'Tick the rows to move first.' })
  expect((await api().category({ courseId, categoryId: outer })).parents).toEqual([])
  // All of them or none.
  await expect(api().moveTo({ courseId, keys: [`item-${exam.id}`, `category-${outer}`], moveTo: inner })).rejects.toThrow()
  expect((await c.find(exam.id)).category_id).toBeNull()
})

test('category and item settings are checked and saved', async () => {
  const given = { name: 'Homework', aggregation: 'mean', max_points: 10 } as const
  expect(await wrong(saveCategory(null, { ...given, min_points: 10, pass_points: 11 }))).toEqual({
    'form.min_points': 'The minimum must be lower than the maximum.',
    'form.pass_points': 'The grade to pass cannot be more than the maximum.',
  })
  expect(await wrong(saveCategory(null, { ...given, name: '' }))).toEqual({ 'form.name': 'Enter a name.' })
  const settings = { ...given, min_points: 1, pass_points: 5.5, is_visible: false, hidden_until: '2099-01-02T10:00', locked: true }
  await saveCategory(null, settings)
  const homework = await idOf('Homework')
  expect((await api().category({ courseId, categoryId: homework })).form).toEqual({ ...category, ...settings })
  expect(await row(`category-${homework}`)).toMatchObject({ isReleased: false, hiddenUntil: new Date('2099-01-02T10:00:00Z'), isLocked: true })
  // Only the course total does without a name, whatever the browser says.
  expect(await wrong(saveCategory(homework, { ...settings, isTotal: true, name: '' }))).toEqual({ name: 'Enter a name.' })

  const save = (form: Partial<typeof item>) => api().saveItem({ courseId, itemId: exam.id, form: { ...item, title: 'Paper exam', info: 'Bring a calculator', ...form } })
  expect(await wrong(save({ min_points: 100 }))).toEqual({ 'form.min_points': 'The minimum must be lower than the maximum.' })
  await save({ min_points: -20 })
  expect(await row(`item-${exam.id}`)).toMatchObject({ info: 'Bring a calculator' })
  expect(await c.find(exam.id)).toMatchObject({ min_points: -20 })
  await save({ is_visible: false, hidden_until: '2099-01-02T10:00', lock_after: '2099-02-03T10:00' })
  expect((await api().item({ courseId, itemId: exam.id })).form).toMatchObject({ is_visible: false, hidden_until: '2099-01-02T10:00', lock_after: '2099-02-03T10:00' })
  expect(await wrong(save({ lock_after: 'never' }))).toHaveProperty('lock_after')
})

test('hiding and locking a category reach everything inside', async () => {
  const outer = await c.part('Outer')
  const inner = await c.part('Inner', { parent_id: outer.id })
  await api().moveTo({ courseId, keys: [`item-${exam.id}`], moveTo: inner.id })
  await api().release({ courseId, key: `category-${outer.id}`, on: false })
  await api().lock({ courseId, key: `category-${outer.id}`, on: true })
  expect(await c.find(exam.id)).toMatchObject({ is_visible: false, locked: true })
  const { headings } = await c.table()
  expect(headings.map((line) => line[0]?.category)).toMatchObject([
    { name: 'Outer', isHidden: true, isLocked: true },
    { name: 'Inner', isHidden: true, isLocked: true },
  ])
  await api().release({ courseId, key: `category-${outer.id}`, on: true })
  expect(await c.find(exam.id)).toMatchObject({ is_visible: true, locked: true })
})

test('one weight takes as many questions in a big gradebook', async () => {
  const save = (weight: number) => queries(() => api().saveWeights({ courseId, weights: { [`item-${exam.id}`]: weight } }))
  await save(5)
  const few = await save(10)
  for (let number = 0; number < 10; number++) await c.item()
  await c.part('Homework')
  expect(await save(20)).toBeLessThanOrEqual(few + 3)
  expect((await c.find(exam.id)).weight).toBe(20)

  const show = () => queries(() => api().setup({ courseId }))
  await c.graded('quiz')
  await show()
  const before = await show()
  for (let number = 0; number < 10; number++) await c.graded('quiz')
  expect(await show()).toBe(before)
})
