import { beforeEach, expect, test } from 'vitest'
import { preferences } from '../../server/core/preferences.ts'
import { type Class, item, makeClass, queries, refused, wrong } from './class.ts'

let c: Class
let exam: { id: number }
beforeEach(async () => {
  c = await makeClass()
  exam = await c.item({ title: 'Paper exam' })
})
const cell = () => ({ courseId: c.courseId, itemId: exam.id, studentId: c.amina.id })
const unmarked = { points: '', feedback: '', excluded: false, is_hidden: false, hidden_until: null, locked: false }
const dialog = { ...unmarked, shown: { points: '', feedback: '' } }
const row = async (name = 'Amina Zeller') => (await c.table()).students.find((student) => student.name === name)

test('a row for each active student and a column for each item', async () => {
  const { item: quiz } = await c.graded('quiz', { title: 'Week one quiz' })
  const gone = await c.graded('quiz', { title: 'Deleted quiz' })
  await c.t.db.updateTable('activities').set({ deleted_at: new Date() }).where('id', '=', gone.activity.id).execute()
  await c.as(c.teacher).release({ courseId: c.courseId, key: `item-${quiz.id}`, on: false })
  const left = await c.t.make.user({ name: 'Left Already' })
  const enrolment = await c.t.make.enrolment({ user_id: left.id, course_id: c.courseId, ended_at: new Date() })
  await c.mark(exam, 64.5)

  const { columns, students, headings, total, hasItems } = await c.table()
  expect([hasItems, headings, total]).toEqual([true, [], 2])
  expect(columns).toMatchObject([
    { kind: 'item', title: 'Paper exam', activityId: null, isReleased: true, isLocked: false, average: { text: '64.50', marks: 1 } },
    { kind: 'item', title: 'Week one quiz', isReleased: false, average: null },
    { kind: 'total', key: 'total-0', title: 'Course total', average: { text: '64.50', marks: 1, percent: '64.50%' } },
  ])
  expect(students).toMatchObject([
    {
      name: 'Amina Zeller',
      email: 'amina@example.test',
      isMe: false,
      marks: { [exam.id]: { points: 64.5, text: '64.50', by: 'Theo Teacher' } },
      percent: '64.50%',
      markedShare: '50.00%',
    },
    { name: 'Ben Adams', marks: {}, percent: '–', markedShare: '0.00%' },
  ])

  await c.t.db.updateTable('enrolments').set({ ended_at: null }).where('id', '=', enrolment.id).execute()
  expect((await c.table()).total).toBe(3)
})

test('marks typed into cells', async () => {
  expect(await c.type(exam, ' 72.5 ')).toBe('Saved 72.5: Amina Zeller, Paper exam.')
  expect(await c.grade(exam)).toMatchObject({ points: 72.5, graded_by: c.teacher.id })
  const assistant = await c.t.make.assistant(c.course)
  await c.type(exam, '0', c.amina, assistant)
  expect(await c.grade(exam)).toMatchObject({ points: 0, graded_by: assistant.id })
  expect(await c.type(exam, '')).toBe('Mark cleared: Amina Zeller, Paper exam.')
  expect(await c.grade(exam)).toMatchObject({ points: null })
})

test('a refused mark says why and keeps the old one', async () => {
  await c.mark(exam, 40)
  for (const value of ['100.01', '-1', '1.234', 'ten', '1e1', 'INF', '7,5']) {
    expect(await wrong(c.type(exam, value)), value).toEqual({ points: 'Enter a mark from 0 to 100, with up to 2 decimals.' })
  }
  const scale = await c.t.make.scale({ course_id: c.courseId, words: ['Poor', 'Fair', 'Great'] })
  const effort = await c.item({ title: 'Effort', type: 'scale', scale_id: scale.id, max_points: 3 })
  for (const value of ['4', '0', '1.5', 'Great']) expect(await wrong(c.type(effort, value)), value).toEqual({ points: 'Choose a word from the scale.' })
  expect(await c.type(effort, '3')).toBe('Saved Great: Amina Zeller, Effort.')
  const note = await c.item({ title: 'Note', type: 'text' })
  expect(await wrong(c.type(note, '1'))).toEqual({ points: 'This item takes feedback only.' })
  expect(await c.grade(exam)).toMatchObject({ points: 40 })
  expect((await row())?.marks[effort.id]).toMatchObject({ points: 3, text: 'Great' })
})

test('two people in the same cell at the same moment leave one of the two marks', async () => {
  const assistant = await c.t.make.assistant(c.course)
  await Promise.all([c.type(exam, '50'), c.type(exam, '60', c.amina, assistant)])
  const rows = await c.t.db.selectFrom('grades').select(['points', 'graded_by']).execute()
  expect([[{ points: 50, graded_by: c.teacher.id }], [{ points: 60, graded_by: assistant.id }]]).toContainEqual(rows)
})

test('the dialog says who set the mark, and saves mark and feedback', async () => {
  const api = c.as(c.teacher)
  expect(await api.details(cell())).toMatchObject({ given: null, back: null, form: unmarked })
  const now = new Date(2026, 11, 1)
  await c.t.at(now)
  await c.mark(exam, 40, c.amina, { feedback: 'First note' })
  expect(await api.details(cell())).toMatchObject({
    item: { title: 'Paper exam', isLocked: false },
    student: 'Amina Zeller',
    given: { by: 'Theo Teacher', at: now },
    form: { points: '40', feedback: 'First note' },
  })
  const assistant = await c.t.make.assistant(c.course)
  expect(await wrong(c.as(assistant).saveDetails({ ...cell(), ...dialog, points: '101' }))).toHaveProperty('points')
  await c.as(assistant).saveDetails({ ...cell(), ...dialog, points: '45', feedback: 'Better', excluded: true })
  expect(await c.grade(exam)).toMatchObject({ points: 45, feedback: 'Better', excluded: true, graded_by: assistant.id })
  expect((await row())?.marks[exam.id]).toMatchObject({ hasFeedback: true, isExcluded: true })
  // A locked grade is unlocked in the same dialog.
  await c.as(assistant).saveDetails({ ...cell(), ...dialog, points: '46', feedback: 'Better', locked: true })
  await expect(c.type(exam, '47')).rejects.toThrow('This grade is locked. Unlock it in the gradebook first.')
  await c.as(assistant).saveDetails({ ...cell(), ...dialog, points: '48', feedback: 'Better' })
  expect(await c.grade(exam)).toMatchObject({ points: 48, locked: false, excluded: false })
})

test('feedback leaves the activity in charge, and one grade can stay hidden until a date', async () => {
  const { item: quiz } = await c.graded('quiz')
  await c.automatic(quiz, 50)
  const here = { ...cell(), itemId: quiz.id }
  const until = '2099-01-02T10:00'
  await c.as(c.teacher).saveDetails({ ...here, ...dialog, points: '50', feedback: 'Nice work', is_hidden: true, hidden_until: until })
  expect(await c.as(c.teacher).details(here)).toMatchObject({ isOverridden: false, given: { by: null }, form: { is_hidden: true, hidden_until: until } })
  await c.automatic(quiz, 65)
  expect(await c.grade(quiz)).toMatchObject({ points: 65, feedback: 'Nice work', is_hidden: true })
  expect(await wrong(c.as(c.teacher).saveDetails({ ...here, ...dialog, is_hidden: true, hidden_until: 'soon' }))).toHaveProperty('hidden_until')
  // The date goes with the tick.
  await c.as(c.teacher).saveDetails({ ...here, ...dialog, points: '65', hidden_until: until })
  expect(await c.grade(quiz)).toMatchObject({ is_hidden: false, hidden_until: null })
})

test('what nobody touched in the dialog stays as it is by then', async () => {
  const { item: quiz } = await c.graded('quiz')
  await c.automatic(quiz, 50)
  // Another attempt is handed in while the teacher writes.
  await c.automatic(quiz, 65)
  const here = { ...cell(), itemId: quiz.id, ...dialog }
  await c.as(c.teacher).saveDetails({ ...here, shown: { points: '50', feedback: '' }, points: '50', feedback: 'Nice work' })
  expect(await c.grade(quiz)).toMatchObject({ points: 65, feedback: 'Nice work', overridden: false })
  await c.as(c.teacher).saveDetails({ ...here, shown: { points: '65', feedback: '' }, points: '70', feedback: '' })
  expect(await c.grade(quiz)).toMatchObject({ points: 70, feedback: 'Nice work', overridden: true })
  await c.as(c.teacher).saveDetails({ ...here, shown: { points: '70', feedback: 'Nice work' }, points: '70', feedback: '' })
  expect(await c.grade(quiz)).toMatchObject({ points: 70, feedback: null })
})

test('the mark of the activity comes back', async () => {
  const { activity, item: quiz } = await c.graded('quiz')
  const attempt = await c.t.make.quizAttempt({ activity_id: activity.id, user_id: c.amina.id, status: 'graded' })
  await c.t.make.quizAnswer({ quiz_attempt_id: attempt.id, max_points: 4, points: 3 })
  await c.mark(quiz, 10)
  const here = { ...cell(), itemId: quiz.id }
  expect(await c.as(c.teacher).details(here)).toMatchObject({ back: 'quiz' })
  await c.as(c.teacher).useActivityMark(here)
  expect(await c.grade(quiz)).toMatchObject({ points: 75, graded_by: null, overridden: false })

  const { item: essay } = await c.graded('assignment')
  await c.mark(essay, 60, c.amina, { source: 'activity' })
  await c.mark(essay, 10)
  expect(await c.as(c.teacher).details({ ...here, itemId: essay.id })).toMatchObject({ isOverridden: true, back: 'activity' })
  await c.as(c.teacher).useActivityMark({ ...here, itemId: essay.id })
  expect(await c.grade(essay)).toMatchObject({ points: 60, overridden: false })

  // Nothing to go back to.
  await c.mark(exam, 40)
  await refused(c.as(c.teacher).useActivityMark(cell()), 404)
})

test('0 for everyone without a mark', async () => {
  await c.mark(exam, 40)
  const zeros = (of = exam) => c.as(c.teacher).fillZeros({ courseId: c.courseId, itemId: of.id, group: null })
  expect(await zeros()).toBe(1)
  expect(await c.grade(exam, c.ben)).toMatchObject({ points: 0, is_filler: true, graded_by: c.teacher.id })
  expect(await zeros()).toBe(0)
  await refused(zeros(await c.item({ type: 'text' })), 404)
  expect(await wrong(zeros(await c.item({ locked: true })))).toHaveProperty('points')
  // Only the chosen group.
  await c.t.db.updateTable('courses').set({ group_mode: 'visible' }).execute()
  const group = await c.t.make.groupOf(c.course, [c.ben])
  const oral = await c.item({ title: 'Oral test' })
  expect(await c.as(c.teacher).fillZeros({ courseId: c.courseId, itemId: oral.id, group: group.id })).toBe(1)
  expect(await c.grade(oral)).toBeUndefined()
})

test('averages are of everyone, not only of this page', async () => {
  const homework = await c.part('Homework')
  await c.as(c.teacher).moveTo({ courseId: c.courseId, keys: [`item-${exam.id}`], moveTo: homework.id })
  await c.t.make.student(c.course, { name: 'Cher' })
  await c.mark(exam, 40)
  await c.mark(exam, 70, c.ben)
  const { students, columns, headings } = await c.table({ search: 'amina@' })
  expect(students.map((one) => one.name)).toEqual(['Amina Zeller'])
  expect(columns.map(({ key, average }) => [key, average?.text, average?.marks])).toEqual([
    [`item-${exam.id}`, '55.00', 2],
    [`total-${homework.id}`, '55.00', 2],
    ['total-0', '55.00', 2],
  ])
  expect(headings).toMatchObject([
    [
      { category: { name: 'Homework', isEmpty: false, isHidden: false, isLocked: false }, span: 2 },
      { category: null, span: 1 },
    ],
  ])
})

test('columns stay collapsed for this person until they are opened', async () => {
  const homework = await c.part('Homework')
  await c.as(c.teacher).moveTo({ courseId: c.courseId, keys: [`item-${exam.id}`], moveTo: homework.id })
  const keys = async (user = c.teacher) => (await c.table({}, user)).columns.map((column) => column.key)
  const fold = (column: string, on = true) => c.as(c.teacher).collapse({ courseId: c.courseId, column, on })
  const [first, second] = [`item-${exam.id}`, `total-${homework.id}`]
  const all = [first, second, 'total-0']
  expect(await keys()).toEqual(all)

  await fold(first)
  await fold('total-0')
  expect(await keys()).toEqual([second])
  expect((await c.table()).folded).toEqual([
    { key: first, title: 'Paper exam' },
    { key: 'total-0', title: 'Course total' },
  ])
  expect(await keys(await c.t.make.assistant(c.course))).toEqual(all)

  await fold(second)
  expect(await keys()).toEqual([])
  for (const key of all) await fold(key, false)
  expect(await keys()).toEqual(all)
  await expect(fold("x' or 1")).rejects.toThrow()
  // What does not exist is not kept.
  await fold('item-999999')
  expect(await preferences.get(await c.t.ctxOf(c.teacher), c.teacher.id, `grades.collapsed.${c.courseId}`, null)).toEqual([])
})

test('sorting, searching and the first letters', async () => {
  for (const name of ['Zoe Adams', 'Bo van Dyk', 'Cher', 'Eloïse Ångström']) await c.t.make.student(c.course, { name })
  const names = async (given: Parameters<Class['table']>[0]) => (await c.table(given)).students.map((one) => one.name)
  expect(await names({})).toEqual(['Amina Zeller', 'Ben Adams', 'Bo van Dyk', 'Cher', 'Eloïse Ångström', 'Zoe Adams'])
  expect((await names({ dir: 'desc' }))[0]).toBe('Zoe Adams')
  expect((await names({ sort: 'last' })).slice(0, 2)).toEqual(['Ben Adams', 'Zoe Adams'])
  expect(await names({ search: 'VAN' })).toEqual(['Bo van Dyk'])
  expect(await names({ search: '%' })).toEqual([])
  expect(await names({ first: 'E' })).toEqual(['Eloïse Ångström'])
  // An accent does not make another letter.
  expect(await names({ last: 'A' })).toEqual(['Ben Adams', 'Eloïse Ångström', 'Zoe Adams'])
  // Every word after the first counts, so a name of two words is found under both.
  for (const last of ['V', 'D']) expect(await names({ last })).toEqual(['Bo van Dyk'])
  expect(await names({ last: 'C' })).toEqual([])

  await c.mark(exam, 0, c.ben)
  await c.mark(exam, 90)
  // Whoever has no mark comes before a 0.
  expect((await names({ sort: String(exam.id) })).slice(-2)).toEqual(['Ben Adams', 'Amina Zeller'])
  expect((await names({ sort: String(exam.id), dir: 'desc' })).slice(0, 2)).toEqual(['Amina Zeller', 'Ben Adams'])
  // Nonsense in the address gives the normal list.
  expect((await c.table({ sort: 'x' as 'name', perPage: 7 as 25, page: 99, first: '%' })).students).toHaveLength(6)
})

test('items: added, changed and deleted by hand', async () => {
  const api = c.as(c.teacher)
  const { courseId } = c
  const save = (itemId: number | null, given: Partial<typeof item>) => api.saveItem({ courseId, itemId, form: { ...item, ...given } })
  await save(null, { title: 'Oral test', max_points: 20, weight: 2.5, is_visible: false })
  const oral = await c.t.db.selectFrom('grade_items').selectAll().where('title', '=', 'Oral test').executeTakeFirstOrThrow()
  expect(oral).toMatchObject({ course_id: courseId, max_points: 20, weight: 2.5, pass_points: null, is_visible: false })
  const { form } = await api.item({ courseId, itemId: oral.id })
  expect(form).toEqual({ ...item, title: 'Oral test', max_points: 20, weight: 2.5, is_visible: false })
  await save(oral.id, { ...form, title: 'Speaking test', pass_points: 10 })
  expect(await c.find(oral.id)).toMatchObject({ title: 'Speaking test', pass_points: 10 })
  await api.deleteItem({ courseId, itemId: oral.id })
  await refused(api.item({ courseId, itemId: oral.id }), 404)

  await c.mark(exam, 60)
  expect(await wrong(save(null, { title: ' ', max_points: 0, pass_points: -1, weight: -1 }))).toMatchObject({
    'form.title': 'Enter a title.',
    'form.max_points': 'Enter more than 0.',
    'form.weight': 'Enter 0 or more.',
  })
  expect(await wrong(save(null, { title: 'Test', max_points: 10, pass_points: 11 }))).toEqual({ 'form.pass_points': 'The pass mark cannot be more than the maximum.' })
  expect(await wrong(save(null, { title: 'Test', type: 'scale' }))).toEqual({ 'form.scale_id': 'Choose a scale.' })
  const scale = await c.t.make.scale({ course_id: null, words: ['No', 'Yes'] })
  expect(await wrong(save(null, { title: 'Test', type: 'scale', scale_id: scale.id, pass_points: 3 }))).toEqual({ pass_points: 'The pass mark cannot be more than the maximum.' })
  expect(await wrong(save(exam.id, { title: 'Paper exam', max_points: 59 }))).toHaveProperty('max_points')
  expect(await c.t.db.selectFrom('grade_items').select('id').where('deleted_at', 'is', null).execute()).toEqual([{ id: exam.id }])
})

test('the item of an activity keeps its name and cannot be deleted', async () => {
  const { item: quiz } = await c.graded('quiz', { title: 'Week one quiz' })
  const { courseId } = c
  const open = await c.as(c.teacher).item({ courseId, itemId: quiz.id })
  expect(open).toMatchObject({ ofActivity: true, form: { title: 'Week one quiz' } })
  await c.as(c.teacher).saveItem({ courseId, itemId: quiz.id, form: { ...open.form, title: 'Renamed', min_points: 5, weight: 3 } })
  expect(await c.find(quiz.id)).toMatchObject({ title: null, activity: { title: 'Week one quiz' }, min_points: 0, type: 'value', weight: 3 })
  await refused(c.as(c.teacher).deleteItem({ courseId, itemId: quiz.id }), 404)
})

test('releasing marks tells the students', async () => {
  const { courseId } = c
  const release = (on: boolean) => c.as(c.teacher).release({ courseId, key: `item-${exam.id}`, on })
  await release(false)
  await c.mark(exam, 70)
  await c.t.jobs.all()
  expect(await c.t.notices(c.amina)).toEqual([])
  await release(true)
  await c.t.jobs.all()
  expect(await c.t.notices(c.amina)).toMatchObject([{ type: 'grade.released', url: `/courses/${courseId}/my-grades` }])
  expect(await c.t.notices(c.ben)).toEqual([])

  await c.as(c.teacher).lock({ courseId, key: `item-${exam.id}`, on: true })
  await expect(c.type(exam, '80')).rejects.toThrow('locked')
  expect((await c.table()).columns[0]).toMatchObject({ isLocked: true })
})

test('the table asks as many questions for a big class with many items', async () => {
  await c.graded('quiz')
  const count = () => queries(() => c.table())
  await count()
  const few = await count()
  for (let number = 0; number < 30; number++) {
    const student = await c.t.make.student(c.course)
    await c.t.make.grade({ grade_item_id: exam.id, user_id: student.id, points: 50 })
  }
  const homework = await c.part('Homework')
  for (let number = 0; number < 5; number++) await c.item({ category_id: homework.id })
  for (let number = 0; number < 5; number++) await c.graded('quiz')
  expect(await count()).toBe(few)
  const { students, columns, total } = await c.table()
  expect([students.length, columns.length, total]).toEqual([25, 14, 32])
  expect((await c.table({ page: 2 })).students).toHaveLength(7)
})
