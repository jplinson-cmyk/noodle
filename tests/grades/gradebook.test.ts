import { beforeEach, expect, test } from 'vitest'
import * as completion from '../../server/core/completion.ts'
import * as gradebook from '../../server/core/gradebook.ts'
import { settings } from '../../server/core/settings.ts'
import { formatPercent } from '../../shared/grades.ts'
import { type Grades, makeGrades, quizScores } from './scene.ts'

let g: Grades
beforeEach(async () => {
  g = await makeGrades()
})
const asTeacher = () => g.as(g.teacher)
const refused = (field: string) => ({ cause: expect.objectContaining({ fields: { [field]: expect.any(String) } }) })
const update = async (item: { id: number }, data: gradebook.ItemData) => gradebook.updateItem(asTeacher(), item, data)

test('the total matches the worked example', async () => {
  await g.mark(await g.item({ weight: 40 }), 72)
  await g.mark(await g.item({ weight: 20, max_points: 10 }), 9)
  await g.item({ weight: 40 })
  const { percent, markedShare } = await g.total(false)
  expect([formatPercent(percent), formatPercent(markedShare)]).toEqual(['78.00%', '60.00%'])
})

test('nothing marked gives no total rather than zero', async () => {
  await g.item()
  expect(await g.total(false)).toEqual({ percent: null, markedShare: 0 })
})

test('a total for the student leaves out what is not released', async () => {
  await g.mark(await g.item(), 80)
  await g.mark(await g.item({ is_visible: false }), 20)
  expect((await g.total(true)).percent).toBe(80)
  expect((await g.total(false)).percent).toBe(50)
})

test('items of deleted activities leave every total', async () => {
  const { activity, item } = await g.graded('assignment')
  await g.mark(item, 10)
  await g.mark(await g.item(), 90)
  await g.change('activities', activity.id, { deleted_at: new Date() })
  expect([(await g.total(false)).percent, (await g.total(true)).percent]).toEqual([90, 90])
})

test('an item is made once, and marks for assignments start hidden', async () => {
  // Without the item that the test kit makes.
  const bare = async (type: string) => g.change('activities', (await g.activity()).id, { type })
  const [assignment, quiz] = [await bare('assignment'), await bare('quiz')]
  const first = await gradebook.itemFor(asTeacher(), assignment)
  expect((await gradebook.itemFor(asTeacher(), assignment)).id).toBe(first.id)
  expect([first.is_visible, (await gradebook.itemFor(asTeacher(), quiz)).is_visible]).toEqual([false, true])
  await settings.change(g.as(await g.make.administrator()), { grades_hide_until_release: false })
  expect((await gradebook.itemFor(asTeacher(), await bare('assignment'))).is_visible).toBe(true)
})

test('recording twice keeps one row and logs old and new values', async () => {
  const item = await g.item()
  await g.mark(item, 40)
  await g.mark(item, 55.5)
  expect(await g.audited('grade.changed')).toEqual([
    expect.objectContaining({ old: { points: null, graded_by: null }, new: { points: 40, graded_by: g.teacher.id } }),
    expect.objectContaining({ old: { points: 40, graded_by: g.teacher.id }, new: { points: 55.5, graded_by: g.teacher.id } }),
  ])
})

test('recording the same mark again logs and tells nothing', async () => {
  const item = await g.item()
  await g.mark(item, 40)
  await g.mark(item, 40)
  expect(await g.audited('grade.changed')).toHaveLength(1)
  expect(await g.told()).toEqual([g.student.id])
})

test.each([20.01, -0.01, Number.NaN, Number.POSITIVE_INFINITY])('a mark of %d of 20 is refused', async (points) => {
  await expect(g.mark(await g.item({ max_points: 20 }), points)).rejects.toMatchObject(refused('points'))
})

test('nobody marks themselves', async () => {
  await expect(g.mark(await g.item(), 100, { markerId: g.student.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
})

test('an automatic mark never replaces a typed one', async () => {
  const item = await g.item()
  await g.automatic(item, 30)
  await g.mark(item, 60)
  await g.automatic(item, 90)
  expect(await g.grade(item)).toMatchObject({ points: 60, graded_by: g.teacher.id })
})

test('feedback is kept unless it is given', async () => {
  const item = await g.item()
  await g.mark(item, 50, { feedback: 'Good start.' })
  await g.mark(item, 60)
  expect((await g.grade(item))?.feedback).toBe('Good start.')
  await g.mark(item, 60, { feedback: '' })
  expect((await g.grade(item))?.feedback).toBeNull()
})

test('clearing a typed quiz mark brings the score of the quiz back', async () => {
  const { item } = await g.graded('quiz')
  quizScores.set(g.student.id, 75)
  await g.automatic(item, 75)
  await g.mark(item, 10)
  await g.mark(item, null)
  expect(await g.grade(item)).toMatchObject({ points: 75, graded_by: null })
})

test('a new maximum scales automatic quiz marks and leaves typed ones', async () => {
  const { item } = await g.graded('quiz')
  const other = await g.make.student(g.course)
  quizScores.set(g.student.id, 75)
  await g.automatic(item, 75)
  await g.mark(item, 5, { of: other })
  await update(item, { max_points: 20 })
  expect([(await g.grade(item))?.points, (await g.grade(item, other))?.points]).toEqual([15, 5])
})

test('the maximum cannot go below a mark already given, nor the pass mark above it', async () => {
  const item = await g.item()
  await g.mark(item, 60)
  await update(item, { max_points: 60 })
  await expect(update(item, { max_points: 59 })).rejects.toMatchObject(refused('max_points'))
  await expect(update(item, { pass_points: 61 })).rejects.toMatchObject(refused('pass_points'))
  await expect(update(item, { type: 'text' })).rejects.toMatchObject(refused('type'))
  expect((await g.find(item.id)).max_points).toBe(60)
})

test('a minimum below zero takes negative marks, and cannot rise above them', async () => {
  const item = await g.item({ min_points: -10, max_points: 10 })
  await g.mark(item, -5)
  await expect(g.mark(item, -10.5)).rejects.toMatchObject(refused('points'))
  await expect(update(item, { min_points: 0 })).rejects.toMatchObject(refused('min_points'))
})

test('a scale takes its words only, and gives the item its maximum', async () => {
  const scale = await g.make.scale({ words: ['Not yet', 'Good', 'Very good'] })
  const item = await gradebook.addManualItem(asTeacher(), g.course.id, { title: 'Oral test', type: 'scale', scale_id: scale.id, max_points: 50 })
  expect(item).toMatchObject({ max_points: 3, words: ['Not yet', 'Good', 'Very good'] })
  await expect(g.mark(item, 1.5)).rejects.toMatchObject(refused('points'))
  await expect(g.mark(item, 0)).rejects.toMatchObject(refused('points'))
  await g.mark(item, 3)
  const elsewhere = await g.make.scale({ course_id: (await g.make.course()).id, words: ['No', 'Yes'] })
  await expect(gradebook.addManualItem(asTeacher(), g.course.id, { title: 'Essay', type: 'scale', scale_id: elsewhere.id })).rejects.toMatchObject(refused('scale_id'))
})

test('only a released mark at the pass mark completes the activity', async () => {
  const { activity, item } = await g.graded('assignment', { completion_rule: 'passed' })
  await update(item, { pass_points: 50, is_visible: false })
  await g.mark(item, 50)
  expect(await g.done(activity.id), 'A hidden mark must not show through the completion tick.').toEqual([])
  await update(item, { is_visible: true })
  expect(await g.done(activity.id)).toEqual([g.student.id])
  await g.mark(item, 49.99)
  expect(await g.done(activity.id)).toEqual([])
  await update(item, { pass_points: 40 })
  expect(await g.done(activity.id)).toEqual([g.student.id])
  await update(item, { is_visible: false })
  expect(await g.done(activity.id)).toEqual([])
})

test('a course that asks for a total is looked at again after a mark', async () => {
  await g.change('courses', g.course.id, { completion_criteria: { match: 'all', grade: 50 } })
  await g.mark(await g.item(), 60)
  await g.t.jobs.all()
  await completion.evaluateLater(asTeacher(), g.course.id)
  await g.t.jobs.all()
  expect(await g.finished()).toBe(true)
})

test('a student is told when a mark is released, and not before', async () => {
  const item = await g.item({ is_visible: false })
  await g.make.student(g.course)
  await g.mark(item, 88)
  expect(await g.told()).toEqual([])
  await update(item, { is_visible: true })
  expect(await g.told()).toEqual([g.student.id])
})

test('nobody is told about a hidden activity, or after leaving', async () => {
  const { item: hidden } = await g.graded('quiz', { is_visible: false })
  await g.mark(hidden, 50)
  const gone = await g.make.student(g.course, { suspended_at: new Date() })
  const left = await g.make.user()
  await g.make.enrolment({ user_id: left.id, course_id: g.course.id, ended_at: new Date() })
  const item = await g.item()
  await g.mark(item, 50, { of: gone })
  await g.mark(item, 50, { of: left })
  expect(await g.told()).toEqual([])
})

test('an assignment can keep quiet about its marks, and a mark hidden again before the worker comes is no news', async () => {
  const { activity, item } = await g.graded('assignment')
  await g.db.updateTable('assignments').set({ notify_students: false }).where('activity_id', '=', activity.id).execute()
  await update(item, { is_visible: true })
  await g.mark(item, 50)
  const other = await g.item()
  await g.mark(other, 50)
  await update(other, { is_visible: false })
  expect(await g.told()).toEqual([])
})

test('the notice never contains the mark or the feedback', async () => {
  const item = await g.item({ title: 'Paper exam' })
  await g.mark(item, 87.25, { feedback: 'Secret feedback' })
  await g.told()
  const [notice] = await g.t.notices(g.student)
  const [mail] = await g.t.mails()
  expect(notice).toMatchObject({ title: 'Your mark for "Paper exam" is ready', url: `/courses/${g.course.id}/my-grades` })
  expect(mail).toMatchObject({ to: g.student.email, subject: 'Your mark for "Paper exam" is ready' })
  expect(JSON.stringify([notice, mail])).not.toMatch(/87\.25|Secret feedback/)
})

test('a switched off gradebook sends the student to the activity', async () => {
  await g.change('courses', g.course.id, { show_grades: false })
  const { activity, item } = await g.graded('quiz')
  await g.automatic(item, 50)
  await g.told()
  expect((await g.t.notices(g.student))[0]?.url).toBe(`/activities/${activity.id}`)
})

test('give zero touches only active students without a mark', async () => {
  const item = await g.item()
  await g.mark(item, 70)
  const unmarked = await g.make.student(g.course)
  const left = await g.make.user()
  await g.make.enrolment({ user_id: left.id, course_id: g.course.id, ended_at: new Date() })
  expect(await gradebook.fillZeros(asTeacher(), await g.find(item.id), g.course)).toBe(1)
  expect([(await g.grade(item))?.points, (await g.grade(item, unmarked))?.points]).toEqual([70, 0])
  expect([await g.grade(item, left), await g.grade(item, g.teacher)]).toEqual([undefined, undefined])
})

test('an assistant with separate groups sees and fills only their group', async () => {
  const [other, assistant] = [await g.make.student(g.course), await g.make.assistant(g.course)]
  const group = await g.make.groupOf(g.course, [g.student, assistant])
  const foreign = await g.make.groupOf(g.course, [other])
  const course = await g.change('courses', g.course.id, { group_mode: 'separate', group_mode_forced: true })
  const { item } = await g.graded('quiz')
  await g.mark(item, 40)
  await g.mark(item, 90, { of: other })

  const ctx = g.as(assistant)
  const all = await gradebook.items(ctx, [course.id])
  expect((await gradebook.students(ctx, course)).map((one) => one.id)).toEqual([g.student.id])
  expect((await gradebook.students(ctx, course, group.id)).map((one) => one.id)).toEqual([g.student.id])
  await expect(gradebook.students(ctx, course, foreign.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const grades = await gradebook.gradesFor(ctx, all, [g.student.id, other.id])
  expect([grades.get(g.student.id)?.[item.id]?.points, grades.get(other.id)]).toEqual([40, {}])
  expect(await gradebook.statistics(ctx, all, await gradebook.studentsWhere(ctx, course, 'grades.user_id'))).toEqual({
    [item.id]: { average: 40, lowest: 40, highest: 40, marks: 1 },
  })

  const empty = await g.item()
  expect(await gradebook.fillZeros(g.as(assistant), empty, course)).toBe(1)
  expect(await g.grade(empty, other)).toBeUndefined()
})

test('averages leave out excluded grades, and the average total fits its category', async () => {
  const [first, second] = [await g.item({ max_points: 50 }), await g.item({ max_points: 50 })]
  const other = await g.make.student(g.course)
  for (const [item, points, of] of [
    [first, 50, g.student],
    [second, 30, g.student],
    [first, 10, other],
  ] as const) {
    await g.mark(item, points, { of })
  }
  await gradebook.flag(asTeacher(), second, g.student.id, { excluded: true })
  const ctx = asTeacher()
  const all = await gradebook.items(ctx, [g.course.id])
  const of = await gradebook.studentsWhere(ctx, g.course, 'grades.user_id')
  expect(await gradebook.statistics(ctx, all, of)).toEqual({ [first.id]: { average: 30, lowest: 10, highest: 50, marks: 2 } })
  // 100% and 20% of the course total.
  const { 0: total } = await gradebook.totalStatistics(ctx, await gradebook.tree(ctx, g.course.id), all, of)
  expect(total).toMatchObject({ percent: 60, lowest: 20, highest: 100, marks: 2 })
})

test('decimals add up without small errors', async () => {
  const item = await g.item()
  for (const points of [1, 1.01, 33.33, 66.67]) await g.mark(item, points, { of: await g.make.student(g.course) })
  const of = await gradebook.studentsWhere(asTeacher(), g.course, 'grades.user_id')
  expect(await gradebook.statistics(asTeacher(), [item], of)).toEqual({ [item.id]: { average: 25.5025, lowest: 1, highest: 66.67, marks: 4 } })
})

test('two marks at the same moment both count, and make one row', async () => {
  const item = await g.item()
  await Promise.all([g.mark(item, 40), g.mark(item, 50), g.mark(item, 60)])
  expect(await g.db.selectFrom('grades').select('id').execute()).toHaveLength(1)
  expect(await g.audited('grade.changed')).toHaveLength(3)
})

test('a column that is switched off keeps its grades for when it comes back', async () => {
  const { activity, item } = await g.graded('quiz')
  await g.mark(item, 70)
  await gradebook.closeColumn(asTeacher(), activity, 'Choose another rule first.')
  expect(await gradebook.items(asTeacher(), [g.course.id])).toEqual([])
  expect((await g.total(false)).percent).toBeNull()
  expect((await gradebook.openColumn(asTeacher(), activity)).id).toBe(item.id)
  expect((await g.total(false)).percent).toBe(70)
  expect(await g.audited('grade.changed')).toEqual(expect.arrayContaining([expect.objectContaining({ restored: item.title })]))
  await expect(gradebook.closeColumn(asTeacher(), { ...activity, completion_rule: 'passed' }, 'Choose another rule first.')).rejects.toMatchObject(refused('completion_rule'))
})

test('a course uses its own letters, else those of the site, else the built-in ones', async () => {
  const letters = async () => (await gradebook.letters(asTeacher(), g.course.id)).map((one) => one.letter)
  expect(await letters()).toHaveLength(11)
  await g.make.gradeLetter({ letter: 'Pass', lower_percent: 50 })
  await g.make.gradeLetter({ letter: 'Fail', lower_percent: 0 })
  expect(await letters()).toEqual(['Pass', 'Fail'])
  await g.make.gradeLetter({ course_id: g.course.id, letter: 'Only', lower_percent: 0 })
  expect(await letters()).toEqual(['Only'])
})
