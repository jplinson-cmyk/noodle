import { beforeEach, expect, test } from 'vitest'
import * as gradebook from '../../server/core/gradebook.ts'
import { type Class, makeClass, queries, type User } from './class.ts'

let c: Class
let exam: { id: number }
let courseId: number
beforeEach(async () => {
  c = await makeClass()
  courseId = c.courseId
  exam = await c.item({ title: 'Paper exam' })
})
const mine = (user = c.amina) => c.as(user).mine({ courseId })
const lines = async (user = c.amina) => (await mine(user)).rows
const user = (student: number | 'all' | null, given: { asStudent?: boolean; group?: number; page?: number } = {}, by = c.teacher) =>
  c.as(by).user({ courseId, group: null, student, asStudent: false, page: 1, ...given })
const rowsOf = async (student: User, asStudent = false) => (await user(student.id, { asStudent })).reports[0]?.rows ?? []

test('a student sees released marks, feedback and the total', async () => {
  const { activity, item: quiz } = await c.graded('quiz', { title: 'Week one quiz', due_at: new Date('2030-05-04T10:00:00Z') })
  await c.mark(quiz, 81.5, c.amina, { feedback: '**Well argued**' })
  const { percent, markedShare, isKept, rows } = await mine()
  expect({ percent, markedShare, isKept }).toEqual({ percent: '81.50%', markedShare: '50.00%', isKept: false })
  expect(rows).toHaveLength(3)
  expect(rows.find((row) => row.title === 'Week one quiz')).toMatchObject({
    kind: 'item',
    activity: { id: activity.id, isOpen: true, due_at: new Date('2030-05-04T10:00:00Z') },
    isHidden: false,
    // Work without a mark does not count yet.
    weight: '100.00%',
    grade: '81.50',
    range: '0–100',
    percent: '81.50%',
    feedback: '**Well argued**',
    contribution: '81.50%',
  })
  expect(rows.find((row) => row.title === 'Paper exam')).toMatchObject({ grade: null, percent: '–', contribution: '–', activity: null })
  expect(rows.at(-1)).toMatchObject({ kind: 'total', id: 0, title: 'Course total', percent: '81.50%' })
})

test('the report shows the own due date of the student', async () => {
  const { activity } = await c.graded('quiz', { title: 'Week one quiz', due_at: new Date('2030-05-04T10:00:00Z') })
  await c.t.make.quizOverride({ activity_id: activity.id, user_id: c.amina.id, due_at: new Date('2030-05-17T10:00:00Z') })
  const dueOf = (rows: Awaited<ReturnType<typeof lines>>) => rows.flatMap((row) => (row.kind === 'item' && row.activity ? [row.activity.due_at?.toISOString().slice(0, 10)] : []))
  expect(dueOf(await lines())).toEqual(['2030-05-17'])
  expect(dueOf(await lines(c.ben))).toEqual(['2030-05-04'])
  // Staff read the same.
  expect(dueOf(await rowsOf(c.amina))).toEqual(['2030-05-17'])
})

test('an unreleased mark does not show anywhere', async () => {
  const { item: essay } = await c.graded('assignment', { title: 'First essay' })
  await c.as(c.teacher).release({ courseId, key: `item-${essay.id}`, on: false })
  await c.mark(essay, 33.25, c.amina, { feedback: 'Hidden feedback' })
  await c.mark(exam, 90)
  const page = JSON.stringify(await mine())
  expect(page).toContain('90.00%')
  for (const secret of ['First essay', '33.25', 'Hidden feedback', '61.6']) expect(page).not.toContain(secret)
  expect(await c.as(c.amina).overview()).toEqual({ studying: [{ id: courseId, title: c.course.title, percent: '90.00%', markedShare: '100.00%' }], marking: [] })

  // One grade of one student.
  await c
    .as(c.teacher)
    .saveDetails({
      courseId,
      itemId: exam.id,
      studentId: c.amina.id,
      points: '90',
      feedback: '',
      excluded: false,
      is_hidden: true,
      hidden_until: null,
      locked: false,
      shown: { points: '90', feedback: '' },
    })
  expect(await lines()).toEqual([])
  expect(await lines(c.ben)).not.toEqual([])
})

test('a hidden activity stays out unless the student has a mark there', async () => {
  await c.graded('quiz', { title: 'Surprise quiz', is_visible: false })
  const { item: gone } = await c.graded('quiz', { title: 'Withdrawn quiz', is_visible: false })
  await c.mark(gone, 70)
  const rows = await lines()
  expect(rows.map((row) => row.title).sort()).toEqual(['Course total', 'Paper exam', 'Withdrawn quiz'])
  // Its name is no link, because the page is closed.
  expect(rows.find((row) => row.title === 'Withdrawn quiz')).toMatchObject({ activity: { isOpen: false } })
})

test('a student never sees marks of somebody else', async () => {
  await c.mark(exam, 12.34, c.ben, { feedback: 'For someone else' })
  const page = JSON.stringify([await mine(), await c.as(c.amina).overview()])
  for (const secret of ['Ben', '12.34', 'For someone else']) expect(page).not.toContain(secret)
})

test('the name of a category with nothing to show is left out', async () => {
  const secret = await c.part('Secret part')
  const hidden = await c.item({ title: 'Draft marks', category_id: secret.id })
  await c.as(c.teacher).release({ courseId, key: `item-${hidden.id}`, on: false })
  expect(JSON.stringify(await mine())).not.toContain('Secret part')
  expect(JSON.stringify(await rowsOf(c.amina))).toContain('Secret part')
})

test('the course can keep its totals while a grade is hidden', async () => {
  const oral = await c.item({ title: 'Oral test' })
  await c.mark(exam, 90)
  const { root } = await gradebook.tree(await c.t.ctxOf(c.teacher), courseId)
  await gradebook.saveCategory(await c.t.ctxOf(c.teacher), courseId, { hides_partial_total: true }, { id: root.id || 0 })
  expect(await mine()).toMatchObject({ isKept: false, percent: '90.00%' })
  await c.as(c.teacher).release({ courseId, key: `item-${oral.id}`, on: false })
  const page = await mine()
  expect(page).toMatchObject({ isKept: true, percent: null })
  expect(page.rows.at(-1)).toMatchObject({ kind: 'total', grade: '–', percent: '–', range: '–' })
  expect((await c.as(c.amina).overview()).studying[0]).toMatchObject({ percent: '–' })
  expect((await rowsOf(c.amina)).at(-1)).toMatchObject({ percent: '90.00%' })
  expect((await rowsOf(c.amina, true)).at(-1)).toMatchObject({ percent: '–' })
})

test('the overview has the courses somebody learns or marks in', async () => {
  await c.mark(exam, 64)
  await c.t.make.course({ title: 'Somewhere else entirely' })
  expect(await c.as(c.amina).overview()).toEqual({ studying: [{ id: courseId, title: c.course.title, percent: '64.00%', markedShare: '100.00%' }], marking: [] })
  expect(await c.as(c.teacher).overview()).toEqual({ studying: [], marking: [{ id: courseId, title: c.course.title, code: 'AST 101' }] })
  expect(await c.as(await c.t.make.user()).overview()).toEqual({ studying: [], marking: [] })
})

test('the user report: weights, contribution, and the view of the student', async () => {
  const draft = await c.item({ title: 'Draft marks' })
  await c.as(c.teacher).release({ courseId, key: `item-${draft.id}`, on: false })
  await c.mark(exam, 40)
  await c.mark(draft, 90)
  // Two items of 100 points: each counts for half, so they add 20% and 45%.
  expect(await rowsOf(c.amina)).toMatchObject([
    { title: 'Paper exam', weight: '50.00%', grade: '40.00', contribution: '20.00%', isHidden: false },
    { title: 'Draft marks', isHidden: true, contribution: '45.00%' },
    { title: 'Course total', percent: '65.00%' },
  ])
  expect(await rowsOf(c.amina, true)).toMatchObject([{ title: 'Paper exam' }, { title: 'Course total', percent: '40.00%' }])
})

test('the user report says whether the pass mark is reached', async () => {
  const ctx = async () => c.t.ctxOf(c.teacher)
  await gradebook.updateItem(await ctx(), exam, { pass_points: 50 })
  await c.mark(exam, 40)
  expect(await rowsOf(c.amina)).toMatchObject([{ pass: { isPassed: false, mark: '50' } }, { pass: null }])
  await gradebook.saveCategory(await ctx(), courseId, { pass_points: 30 }, { id: 0 })
  expect(await rowsOf(c.amina)).toMatchObject([{ pass: { isPassed: false } }, { pass: { isPassed: true } }])
})

test('the user report of everybody, a few on a page', async () => {
  for (let number = 0; number < 10; number++) await c.t.make.student(c.course, { name: `Student ${number}` })
  const first = await user('all')
  expect([first.total, first.reports.length, first.reports[0]?.name, first.everyone.length]).toEqual([12, 10, 'Amina Zeller', 12])
  expect((await user('all', { page: 9 })).reports).toHaveLength(2)
  expect((await user(null)).reports).toEqual([])
  await c.t.db.updateTable('courses').set({ group_mode: 'visible' }).execute()
  const group = await c.t.make.groupOf(c.course, [c.ben])
  expect((await user('all', { group: group.id })).reports.map((one) => one.name)).toEqual(['Ben Adams'])
  expect((await user(c.amina.id, { group: group.id })).reports).toEqual([])

  const count = () => queries(() => user('all'))
  await c.graded('quiz')
  await count()
  const few = await count()
  for (let number = 0; number < 5; number++) await c.graded('quiz')
  expect(await count()).toBe(few)
})

test('the summary has the numbers of each item', async () => {
  await c.mark(exam, 40)
  await c.mark(exam, 80, c.ben)
  await c.item({ title: 'Note', type: 'text' })
  const scale = await c.t.make.scale({ course_id: courseId, words: ['Poor', 'Fair', 'Great'] })
  // A weight of 0 leaves it out of the total.
  const effort = await c.item({ title: 'Effort', type: 'scale', scale_id: scale.id, max_points: 3, weight: 0 })
  await c.mark(effort, 1)
  await c.mark(effort, 2, c.ben)
  expect(await c.as(c.teacher).summary({ courseId, group: null })).toEqual({
    items: [
      { id: exam.id, title: 'Paper exam', activity: null, average: '60.00', lowest: '40.00', highest: '80.00', marks: 2 },
      { id: effort.id, title: 'Effort', activity: null, average: '1.50', lowest: 'Poor', highest: 'Fair', marks: 2 },
    ],
    total: { average: '60.00%', lowest: '40.00%', highest: '80.00%', marks: 2 },
  })
})

test('the history has every change, and filters', async () => {
  const assistant = await c.t.make.assistant(c.course, { name: 'Asha Assistant' })
  await c.type(exam, '40')
  await c.t.as(assistant).gradebook.saveDetails({
    ...{ courseId, itemId: exam.id, studentId: c.amina.id, points: '45', feedback: 'Better' },
    ...{ excluded: true, is_hidden: false, hidden_until: null, locked: false, shown: { points: '40', feedback: '' } },
  })
  await c.type(exam, '80', c.ben)
  const { events, graders, total } = await c.history()
  expect(total).toBe(4)
  expect(events[0]).toMatchObject({ student: 'Ben Adams', item: 'Paper exam', before: '–', after: '80.00', by: 'Theo Teacher', source: 'Gradebook', changes: [] })
  expect(events.slice(1, 3).map(({ before, after, by, changes }) => [before, after, by, changes])).toEqual([
    ['40.00', '45.00', 'Asha Assistant', ['Feedback changed']],
    [null, null, 'Asha Assistant', ['Excluded']],
  ])
  expect(graders.map((one) => one.name)).toEqual(['Asha Assistant', 'Theo Teacher'])
  // The text of the feedback is not in it.
  expect(JSON.stringify(events)).not.toContain('Better')

  const count = async (given: Parameters<Class['history']>[0]) => (await c.history(given)).total
  expect(await count({ student: c.ben.id })).toBe(1)
  expect(await count({ grader: assistant.id })).toBe(2)
  expect(await count({ grader: 'none' })).toBe(0)
  expect(await count({ item: exam.id })).toBe(4)
  const { item: quiz } = await c.graded('quiz')
  await c.automatic(quiz, 77)
  expect((await c.history({ grader: 'none' })).events).toMatchObject([{ by: null, source: 'Activity', after: '77.00' }])
  // Without the first grade of each cell.
  expect(await count({ revised: true })).toBe(2)

  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
  expect(await count({ from: day(2) })).toBe(0)
  expect(await count({ to: day(2) })).toBe(5)
  expect(await count({ to: day(-2) })).toBe(0)
  expect(await count({ from: 'soon' })).toBe(5)
})

test('the history has whole days in the time zone of the reader', async () => {
  await c.t.db.updateTable('users').set({ timezone: 'Asia/Tokyo' }).where('id', '=', c.teacher.id).execute()
  await c.type(exam, '40')
  // 23:30 on 2 March in UTC is 3 March in Tokyo.
  await c.t.db
    .updateTable('audit_events')
    .set({ created_at: new Date('2026-03-02T23:30:00Z') })
    .where('name', '=', 'grade.changed')
    .execute()
  const count = async (from: string, to: string) => (await c.history({ from, to })).total
  expect([await count('2026-03-02', '2026-03-02'), await count('2026-03-03', '2026-03-03')]).toEqual([0, 1])
})
