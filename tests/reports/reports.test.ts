import type { inferRouterInputs } from '@trpc/server'
import { beforeEach, expect, test } from 'vitest'
import { audit } from '../../server/core/audit.ts'
import { record } from '../../server/core/completion.ts'
import type { reportsRouter } from '../../server/modules/reports/router.ts'
import { type Class, makeClass, queries, refused, type User } from '../people/class.ts'

type Input = inferRouterInputs<typeof reportsRouter>
let c: Class
beforeEach(async () => {
  c = await makeClass()
})

const wrote = async (person: User | null, name: string, about: Parameters<typeof audit>[2] = {}, courseId: number | null = c.courseId) =>
  audit(person ? await c.t.ctxOf(person) : c.t.ctx, name, { ...about, courseId })
const viewed = async (person: User, activity: { id: number }, times = 1) => {
  for (let i = 0; i < times; i++) await wrote(person, 'activity.viewed', { subject: ['activity', activity.id] })
}
const api = (person: User = c.teacher) => c.t.as(person).reports
const log = async (filters: Partial<Input['logs']> = {}, person?: User) => api(person).logs({ courseId: c.courseId, ...filters })
const events = async (filters: Partial<Input['logs']> = {}, person?: User) => (await log(filters, person)).rows.map((row) => row.event).sort()
const file = async (path: string, person: User = c.teacher) => c.t.http(person).get(`/api/courses/${c.courseId}/reports/${path}`)
const table = (filters: Partial<Input['completion']> = {}, person?: User) => api(person).completion({ courseId: c.courseId, ...filters })
const separate = () => c.t.db.updateTable('courses').set({ group_mode: 'separate', group_mode_forced: true }).where('id', '=', c.courseId).execute()

test('every report asks who may open it', async () => {
  const { t, courseId } = c
  const page = await t.make.activity({ course_id: courseId, completion_rule: 'viewed' })
  const { expectRights, student } = await t.everybody(c.course)
  const staff = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const editors = { ...staff, assistant: 403 } as const
  const on = { courseId, activityId: page.id }

  await expectRights((api) => api.reports.frame({ courseId }), staff)
  await expectRights((api) => api.reports.logs({ courseId }), editors)
  await expectRights((api) => api.reports.liveLogs({ courseId }), editors)
  await expectRights((api) => api.reports.views({ courseId }), staff)
  await expectRights((api) => api.reports.participation(on), staff)
  await expectRights((api) => api.reports.idle(on), staff)
  await expectRights((api) => api.reports.completion({ courseId }), staff)
  await expectRights((api) => api.reports.setCompletion({ ...on, userId: student.id, done: true }), staff)
  await expectRights((_, person) => t.http(person).get(`/api/courses/${courseId}/reports/logs/csv`), editors)
  await expectRights((_, person) => t.http(person).get(`/api/courses/${courseId}/reports/activity-completion/csv`), staff)
})

test('the list offers only reports the person may open', async () => {
  const names = async (person: User) => (await api(person).frame({ courseId: c.courseId })).reports.map((report) => report.label)
  expect(await names(c.teacher)).toEqual(['Logs', 'Live logs', 'Activity report', 'Course participation', 'Activity completion', 'Course completion'])
  expect(await names(await c.t.make.assistant(c.course))).toEqual(['Activity report', 'Course participation', 'Activity completion', 'Course completion'])
})

test('staff set and clear completion, and it shows who did', async () => {
  const { t, courseId, student } = c
  const assistant = await t.make.assistant(c.course)
  const quiz = await t.make.quiz({ course_id: courseId, completion_rule: 'submitted' })
  const set = (done: boolean) => api(assistant).setCompletion({ courseId, activityId: quiz.id, userId: student.id, done })
  const cell = async () => (await table({}, assistant)).students.find((one) => one.id === student.id)?.cells[0]

  expect(await cell()).toBeNull()
  await set(true)
  // Two people press the same button.
  await set(true)
  expect(await cell()).toEqual({ state: 'done', at: expect.any(Date), byStaff: true })
  const rows = await t.db.selectFrom('activity_completions').select('set_by').execute()
  expect(rows).toEqual([{ set_by: assistant.id }])

  await set(false)
  expect(await cell()).toBeNull()
  const lines = await t.db.selectFrom('audit_events').select('data').where('name', '=', 'completion.changed').orderBy('id').execute()
  expect(lines.map((line) => line.data)).toEqual(
    expect.arrayContaining([
      { student_id: student.id, done: true },
      { student_id: student.id, done: false },
    ]),
  )
})

test('setting completion stays inside the course and the reach of the person', async () => {
  const { t, courseId, student, outsider } = c
  const assistant = await t.make.assistant(c.course)
  const page = await t.make.activity({ course_id: courseId, completion_rule: 'viewed' })
  const foreign = await t.make.activity({ completion_rule: 'viewed' })
  const free = await t.make.activity({ course_id: courseId })
  const deleted = await t.make.activity({ course_id: courseId, completion_rule: 'viewed', deleted_at: new Date() })
  const set = (activity: { id: number }, person: User, by?: User) => api(by).setCompletion({ courseId, activityId: activity.id, userId: person.id, done: true })

  for (const one of [foreign, free, deleted]) await refused(set(one, student), 404)
  for (const one of [outsider, assistant]) await refused(set(page, one), 404)
  await separate()
  expect((await table({}, assistant)).students).toEqual([])
  await refused(set(page, student, assistant), 404)
  await t.db.updateTable('courses').set({ completion_enabled: false }).where('id', '=', courseId).execute()
  await refused(set(page, student), 404)
  expect(await t.db.selectFrom('activity_completions').select('id').execute()).toEqual([])
})

test('a mark below the pass mark shows as not passed', async () => {
  const { t, courseId, student } = c
  const essay = await t.make.assignment({ course_id: courseId, completion_rule: 'passed' })
  const item = await t.db.updateTable('grade_items').set({ max_points: 10, pass_points: 5 }).where('activity_id', '=', essay.id).returning('id').executeTakeFirstOrThrow()
  await t.make.grade({ grade_item_id: item.id, user_id: student.id, points: 3 })
  expect((await table()).students[0]?.cells).toEqual([{ state: 'failed' }])
  expect((await file('activity-completion/csv')).body).toContain('Did not pass')
})

test('the completion report has filters, and the file holds every page', async () => {
  const { t, courseId, student } = c
  await t.db.updateTable('users').set({ name: 'Ana Lopez' }).where('id', '=', student.id).execute()
  const ben = await c.named('Ben Stone')
  await c.named('Élodie Ørsted')
  const page = await t.make.activity({ course_id: courseId, title: 'Read me', completion_rule: 'viewed' })
  const week = await t.make.section({ course_id: courseId, title: 'Tides' })
  await t.make.activity({ section_id: week.id, title: 'Tick me', completion_rule: 'manual' })
  await t.make.activity({ course_id: courseId, title: 'Nothing to finish' })
  await record(t.ctx, page, ben.id, 'viewed')
  const red = await t.make.groupOf(c.course, [ben], { name: 'Red' })
  const names = async (filters: Partial<Input['completion']>) => (await table(filters)).students.map((one) => one.name)

  expect(await names({})).toEqual(['Ana Lopez', 'Ben Stone', 'Élodie Ørsted'])
  expect(await names({ first: 'A' })).toEqual(['Ana Lopez'])
  expect(await names({ first: 'E', last: 'O' })).toEqual(['Élodie Ørsted'])
  expect(await names({ group: red.id })).toEqual(['Ben Stone'])
  expect((await table()).activities).toMatchObject([
    { title: 'Read me', byHand: false },
    { title: 'Tick me', byHand: true },
  ])
  expect((await table({ section: week.id })).activities.map((one) => one.title)).toEqual(['Tick me'])
  expect((await table({ section: 999_999 })).activities).toEqual([])

  const { body, headers } = await file('activity-completion/csv')
  expect(headers['content-disposition']).toContain('bio-101-activity-completion.csv')
  expect(body).toContain('Read me')
  expect(body).toContain('Ana Lopez')
  expect((await file(`activity-completion/csv?group=${red.id}`)).body).not.toContain('Ana Lopez')
  expect((await file('activity-completion/xlsx')).statusCode).toBe(200)
  expect((await file('activity-completion/html')).statusCode).toBe(404)
  expect(await events({ action: 'view' })).toEqual(Array(3).fill('Activity completion downloaded'))

  await t.db.updateTable('courses').set({ completion_enabled: false }).where('id', '=', courseId).execute()
  expect(await table()).toMatchObject({ isOn: false, canEdit: true, students: [] })
  expect((await file('activity-completion/csv')).statusCode).toBe(404)
})

test('completion keeps the time of anonymous work to itself', async () => {
  const { t, courseId, student } = c
  const essay = await t.make.assignment({ course_id: courseId, title: 'Essay', completion_rule: 'submitted' }, { blind: true })
  const survey = await t.make.feedback({ course_id: courseId, title: 'Survey', completion_rule: 'submitted' }, { is_anonymous: true })
  for (const { id } of [essay, survey]) await t.make.activityCompletion({ activity_id: id, user_id: student.id })
  const times = async () => (await table()).students[0]?.cells.map((cell) => cell?.state === 'done' && cell.at !== null)

  expect(await times()).toEqual([false, false])
  expect((await file('activity-completion/csv')).body).toContain('Done,Done')
  await t.db.updateTable('assignments').set({ revealed_at: new Date() }).where('activity_id', '=', essay.id).execute()
  expect(await times()).toEqual([true, false])
})

test('no report asks more questions for more people', async () => {
  const { t, courseId, student } = c
  const page = await t.make.activity({ course_id: courseId, completion_rule: 'viewed' })
  const essay = await t.make.assignment({ course_id: courseId })
  const work = async (person: User) => {
    await viewed(person, page)
    const { id } = await t.make.submission({ activity_id: essay.id, user_id: person.id, status: 'submitted' })
    await wrote(person, 'submission.submitted', { subject: ['submission', id], data: { people: [person.id] } })
  }
  const all = async () => [
    await queries(() => table()),
    await queries(() => api().participation({ courseId, activityId: page.id })),
    await queries(() => log()),
    await queries(() => log({ person: student.id })),
    await queries(() => api().liveLogs({ courseId })),
    await queries(() => api().views({ courseId })),
  ]
  await work(student)
  // The first request of somebody writes down that they are here.
  await table()
  const before = await all()
  for (let i = 0; i < 6; i++) await work(await t.make.student(c.course))
  expect(await all()).toEqual(before)
})

test('participation shows who did nothing, and who to write to', async () => {
  const { t, courseId, student } = c
  await t.at('2026-03-02 09:00')
  const assistant = await t.make.assistant(c.course)
  const idle = await c.named('Ida Idle')
  await c.named('Gone Away', { ended_at: new Date() })
  const essay = await t.make.assignment({ course_id: courseId, title: 'Essay' })
  await viewed(student, essay, 3)
  await t.make.submission({ activity_id: essay.id, user_id: student.id, status: 'submitted' })
  await t.make.submission({ activity_id: essay.id, user_id: student.id, status: 'draft' })
  await t.at('2026-03-07 09:00')
  const on = { courseId, activityId: essay.id }
  const times = async (more: Partial<Input['participation']> = {}, person?: User) =>
    Object.fromEntries((await api(person).participation({ ...on, ...more })).people.map((one) => [one.name, one.times]))

  expect(await times()).toEqual({ 'Zoe Yang': 3, 'Ida Idle': 0 })
  expect(await times({ action: 'posts' })).toEqual({ 'Zoe Yang': 1, 'Ida Idle': 0 })
  expect(Object.keys(await times({ role: 'any' })).sort()).toEqual([assistant.name, 'Ida Idle', 'Theo Teacher', 'Zoe Yang'].sort())
  expect(Object.keys(await times({ role: 'teacher' }))).toEqual(['Theo Teacher'])

  // The message goes the same way as from the list of participants.
  const ids = await api().idle(on)
  expect(ids).toEqual([(await c.enrolmentOf(idle)).id])
  await t.as(c.teacher).people.message({ courseId, ids, text: 'Please start' })
  expect(await t.db.selectFrom('conversation_members').select('user_id').where('user_id', '=', idle.id).execute()).toHaveLength(1)

  expect(await times({ period: 2 })).toEqual({ 'Zoe Yang': 0, 'Ida Idle': 0 })
  expect(await times({ period: 7 })).toEqual({ 'Zoe Yang': 3, 'Ida Idle': 0 })

  const red = await t.make.groupOf(c.course, [idle, assistant])
  expect(await times({ group: red.id })).toEqual({ 'Ida Idle': 0 })
  await separate()
  expect(await times({}, assistant)).toEqual({ 'Ida Idle': 0 })
  expect(await api(assistant).idle({ ...on, action: 'posts' })).toEqual(ids)
})

test('participation counts posts of every kind of activity that has them', async () => {
  const { t, courseId, student } = c
  const place = { course_id: courseId }
  const by = { user_id: student.id }
  const quiz = await t.make.quiz(place)
  await t.make.quizAttempt({ ...by, activity_id: quiz.id })
  const choice = await t.make.choice(place)
  await t.make.choiceAnswer({ ...by, choice_option_id: (await t.make.choiceOption({ activity_id: choice.id })).id })
  const glossary = await t.make.glossary(place)
  await t.make.glossaryEntry({ ...by, activity_id: glossary.id })
  await t.make.glossaryEntry({ ...by, activity_id: glossary.id, deleted_at: new Date() })
  const database = await t.make.database(place)
  await t.make.record({ ...by, activity_id: database.id })
  const workshop = await t.make.workshop(place)
  await t.make.workshopSubmission({ ...by, activity_id: workshop.id })
  const forum = await t.make.forum(place)
  await t.make.post({ ...by, discussion_id: (await t.make.discussion({ activity_id: forum.id })).id })
  await t.make.post({ ...by, discussion_id: (await t.make.discussion({ activity_id: forum.id, deleted_at: new Date() })).id })
  const wiki = await t.make.wiki(place)
  await t.make.wikiVersion({ ...by, wiki_page_id: (await t.make.wikiPage({ activity_id: wiki.id })).id })
  const page = await t.make.activity(place)

  const posts = (activity: { id: number }) => api().participation({ courseId, activityId: activity.id, action: 'posts' })
  for (const activity of [quiz, choice, glossary, database, workshop, forum, wiki]) expect([activity.type, (await posts(activity)).people[0]?.times]).toEqual([activity.type, 1])
  expect(await posts(page)).toMatchObject({ isCounted: false, people: [] })
  await refused(api().idle({ courseId, activityId: page.id, action: 'posts' }), 404)
  const foreign = await t.make.activity()
  expect(await posts(foreign)).toMatchObject({ title: null, people: [] })
  await refused(api().idle({ courseId, activityId: foreign.id }), 404)
})

test('the activity report counts views and people', async () => {
  const { t, courseId, student } = c
  const assistant = await t.make.assistant(c.course)
  const page = await t.make.activity({ course_id: courseId, title: 'Read me' })
  await t.make.activity({ course_id: courseId, type: 'label', title: 'Only words' })
  const sub = await t.make.activity({ course_id: courseId, type: 'subsection' })
  const inner = await t.db.selectFrom('sections').select('id').where('parent_activity_id', '=', sub.id).executeTakeFirstOrThrow()
  await t.make.activity({ course_id: courseId, section_id: inner.id, title: 'Further in' })
  await viewed(student, page, 2)
  await viewed(assistant, page)

  const report = async (group = 0, person?: User) => (await api(person).views({ courseId, group })).sections.flatMap((section) => section.activities)
  expect(await report()).toMatchObject([
    { title: 'Read me', seen: { views: 3, people: 2, last: expect.any(Date) } },
    { title: 'Further in', seen: null },
  ])
  const red = await t.make.groupOf(c.course, [student])
  expect((await report(red.id))[0]?.seen).toMatchObject({ views: 2, people: 1 })
  await separate()
  // Their own.
  expect((await report(0, assistant))[0]?.seen).toMatchObject({ views: 1, people: 1 })
})

test('logs have filters and stay inside the course', async () => {
  const { t, courseId, student, teacher } = c
  await t.at('2026-03-02 09:00')
  const page = await t.make.activity({ course_id: courseId, title: 'Read me' })
  await viewed(student, page)
  await wrote(null, 'group.member_added', { data: { name: 'Red', user_id: student.id, all: true, before: null } })
  await wrote(teacher, 'group.updated', { data: { name: 'Blue' } })
  await wrote(teacher, 'group.deleted', { data: { name: 'Elsewhere' } }, (await t.make.course()).id)

  expect(await events()).toEqual(['Activity viewed', 'Group member added', 'Group updated'])
  expect(await events({ action: 'view' })).toEqual(['Activity viewed'])
  expect(await events({ action: 'create' })).toEqual(['Group member added'])
  expect(await events({ action: 'update' })).toEqual(['Group updated'])
  expect(await events({ action: 'delete' })).toEqual([])
  expect(await events({ activityId: page.id })).toEqual(['Activity viewed'])
  expect(await events({ person: student.id })).toEqual(['Activity viewed'])
  expect(await events({ day: '2026-03-02' })).toHaveLength(3)
  expect(await events({ day: '2026-03-01' })).toEqual([])
  expect(await events({ day: 'yesterday' })).toHaveLength(3)

  const { rows, people, activities } = await log({ action: 'create' })
  expect(rows).toMatchObject([
    { who: 'System', affected: 'Zoe Yang', context: 'Marine Biology', component: 'Group', description: 'Name: Red; All: yes; Before: empty', origin: 'System' },
  ])
  expect(people.map((one) => one.label)).toEqual(['Theo Teacher', 'Zoe Yang'])
  expect(activities).toEqual([{ value: page.id, label: 'Read me' }])
  expect((await log({ action: 'view' })).rows).toMatchObject([{ who: 'Zoe Yang', affected: '-', context: 'Read me', origin: 'Web' }])

  const { body } = await file('logs/csv')
  expect(body).toContain(',-,')
  expect(body).not.toContain("'-")
  expect(body).toContain('Read me')
  expect(body).not.toContain('Elsewhere')
  expect((await file('logs/csv?action=delete')).body).not.toContain('Read me')
  for (const format of ['xlsx', 'html', 'json']) expect([format, (await file(`logs/${format}?day=nonsense&person=x`)).statusCode]).toEqual([format, 200])
  expect((await file('logs/exe')).statusCode).toBe(404)
  expect(await events({ action: 'view' })).toEqual(['Activity viewed', ...Array(5).fill('Logs downloaded')])
})

test('a day in the log is a day where the reader is', async () => {
  const { t, teacher } = c
  await t.at('2026-03-02 23:30')
  await wrote(teacher, 'group.updated')
  await t.db.updateTable('users').set({ timezone: 'Asia/Tokyo' }).where('id', '=', teacher.id).execute()
  expect(await events({ day: '2026-03-02' })).toEqual([])
  expect(await events({ day: '2026-03-03' })).toEqual(['Group updated'])
})

test('the log can be read by activity, by what it means and by where it came from', async () => {
  const { t, courseId, student, teacher } = c
  const essay = await t.make.assignment({ course_id: courseId, title: 'Essay' })
  const forum = await t.make.forum({ course_id: courseId, title: 'Chat' })
  await viewed(student, essay)
  const work = await t.make.submission({ activity_id: essay.id, user_id: student.id, status: 'submitted' })
  await wrote(student, 'submission.submitted', { subject: ['submission', work.id] })
  const item = await t.db.selectFrom('grade_items').select('id').where('activity_id', '=', essay.id).executeTakeFirstOrThrow()
  const grade = await t.make.grade({ grade_item_id: item.id, user_id: student.id })
  await wrote(teacher, 'grade.changed', { subject: ['grade', grade.id] })
  const post = await t.make.post({ user_id: student.id, discussion_id: (await t.make.discussion({ activity_id: forum.id })).id })
  await wrote(teacher, 'post.removed', { subject: ['post', post.id] })
  await wrote(teacher, 'group.updated')
  await wrote(null, 'course.restored', { subject: ['course', courseId] })

  expect(await events({ activityId: essay.id })).toEqual(['Activity viewed', 'Grade changed', 'Submission submitted'])
  expect(await events({ activityId: forum.id })).toEqual(['Post removed'])
  expect(await events({ level: 'participating' })).toEqual(['Activity viewed', 'Submission submitted'])
  expect(await events({ level: 'teaching' })).toEqual(['Course restored', 'Grade changed', 'Post removed'])
  expect(await events({ level: 'other' })).toEqual(['Group updated'])
  expect(await events({ origin: 'cli' })).toEqual(['Course restored'])
  expect(await events({ origin: 'web' })).toHaveLength(5)
  expect(await events({ origin: 'nonsense', level: 'nonsense' } as never)).toHaveLength(6)
  expect((await log({ activityId: forum.id })).rows).toMatchObject([{ who: 'Theo Teacher', affected: 'Zoe Yang', context: 'Chat', component: 'Post' }])
})

test('the log keeps the names of anonymous work hidden', async () => {
  const { t, courseId, student } = c
  const essay = await t.make.assignment({ course_id: courseId, title: 'Essay' }, { blind: true })
  const work = await t.make.submission({ activity_id: essay.id, user_id: student.id, status: 'submitted' })
  await wrote(student, 'submission.submitted', { subject: ['submission', work.id], data: { number: 7 } })
  await wrote(student, 'group.updated')
  const red = await t.make.groupOf(c.course, [student])
  const hidden = { who: 'Name hidden', affected: 'Name hidden', context: 'Essay', description: '', ip: '' }

  expect((await log({ activityId: essay.id })).rows).toMatchObject([hidden])
  expect((await api().liveLogs({ courseId })).rows[1]).toMatchObject(hidden)
  expect((await file('logs/csv')).body).toContain('"Name hidden","Name hidden",Essay')
  // A list about one person would tell whose work it is, also after the assignment was deleted.
  for (const filters of [{ person: student.id }, { group: red.id }]) {
    expect(await log(filters)).toMatchObject({ leavesOut: true, total: 1 })
    expect(await events(filters)).toEqual(['Group updated'])
  }
  await t.db.updateTable('activities').set({ deleted_at: new Date() }).where('id', '=', essay.id).execute()
  expect(await events({ person: student.id })).toEqual(['Group updated'])

  await t.db.updateTable('assignments').set({ revealed_at: new Date() }).where('activity_id', '=', essay.id).execute()
  expect((await log({ activityId: essay.id })).rows).toMatchObject([{ who: 'Zoe Yang', affected: 'Zoe Yang', description: 'Number: 7' }])
  expect(await events({ person: student.id })).toHaveLength(2)
})

test('long lists of names and long texts are cut on the page, and pages follow each other', async () => {
  const { t, teacher } = c
  const many: number[] = []
  for (let i = 0; i < 12; i++) many.push((await t.make.user({ name: `Person ${String(i).padStart(2, '0')}` })).id)
  await wrote(teacher, 'group.members_added', { data: { people: many, note: 'x'.repeat(2000) } })
  const [row] = (await log()).rows
  expect(row?.affected).toMatch(/^Person 00, .*Person 09 and 2 more$/)
  expect(row?.description.length).toBeLessThan(400)
  expect((await file('logs/csv')).body).toContain('x'.repeat(2000))

  await t.db
    .insertInto('audit_events')
    .values(Array.from({ length: 105 }, (_, i) => ({ name: `lot.${i}`, course_id: c.courseId, created_at: new Date(i * 1000) })))
    .execute()
  expect((await log({ page: 1 })).rows).toHaveLength(100)
  expect((await log({ page: 2 })).rows.at(-1)?.event).toBe('Lot 0')
  expect((await api().liveLogs({ courseId: c.courseId })).rows).toHaveLength(100)
})
