import { beforeEach, describe, expect, test } from 'vitest'
import { type Api, type Kit, makeKit, type Row } from '../kit/index.ts'
import { adminOnly, queries } from './scene.ts'

let t: Kit
let admin: Row<'users'>
let api: Api
beforeEach(async () => {
  t = await makeKit()
  await t.at('2026-07-10 12:00')
  admin = await t.make.administrator({ name: 'Ada Admin', timezone: 'America/New_York' })
  api = t.as(admin)
})

type Event = { user_id?: number | null; course_id?: number; subject?: [string, number]; data?: unknown; at?: string; ip_address?: string }
const happened = (name: string, { subject, data, at = '2026-07-10 10:00', ...more }: Event = {}) =>
  t.db
    .insertInto('audit_events')
    .values({
      name,
      subject_type: subject?.[0],
      subject_id: subject?.[1],
      data: data === undefined ? null : JSON.stringify(data),
      created_at: new Date(`${at.replace(' ', 'T')}Z`),
      ...more,
    })
    .execute()
const names = async (filters: Partial<Record<'person' | 'course' | 'event' | 'from' | 'to', string>>) => (await api.site.logs(filters)).rows.map((row) => row.event)

test('only an administrator reads the logs', async () => {
  const who = await t.everybody(await t.make.course())
  await who.expectRights((api) => api.site.logs({}), adminOnly)
  await who.expectRights((api) => api.site.eventNames(), adminOnly)
  await who.expectRights((_, person) => t.http(person).get('/admin/audit/export'), adminOnly)
})

describe('filters', () => {
  test('by course, event and person', async () => {
    const biology = await t.make.course({ title: 'Biology', code: 'BIO-1' })
    const stella = await t.make.user({ name: 'Stella Star', email: 'stella@school.test' })
    await happened('course.viewed', { course_id: biology.id, user_id: stella.id })
    await happened('user.login_failed', { subject: ['user', stella.id] })
    await happened('grade.changed', { user_id: admin.id, data: { student_id: stella.id } })

    expect(await names({})).toEqual(['Grade changed', 'User login failed', 'Course viewed'])
    for (const course of ['biol', 'bio-1']) expect(await names({ course })).toEqual(['Course viewed'])
    expect(await names({ event: 'grade.changed' })).toEqual(['Grade changed'])
    expect(await names({ event: 'grade' })).toEqual([])
    // What they did and what happened to their account.
    for (const person of ['star', 'STELLA@']) expect(await names({ person })).toEqual(['User login failed', 'Course viewed'])
    // Not a pattern: a percent sign is a percent sign.
    expect(await names({ person: '%' })).toEqual([])
    expect(await api.site.eventNames()).toEqual([
      { value: 'course.viewed', label: 'Course viewed' },
      { value: 'grade.changed', label: 'Grade changed' },
      { value: 'user.login_failed', label: 'User login failed' },
    ])
  })

  test('by day, in the zone of the reader', async () => {
    // In New York it is four hours earlier.
    await happened('one.late', { at: '2026-07-02 03:59' })
    await happened('two.early', { at: '2026-07-02 04:00' })
    await happened('three.evening', { at: '2026-07-03 03:59' })
    await happened('four.after', { at: '2026-07-03 04:00' })
    expect(await names({ from: '2026-07-02', to: '2026-07-02' })).toEqual(['Three evening', 'Two early'])
    expect(await names({ to: '2026-07-01' })).toEqual(['One late'])
    for (const nonsense of ['2026-02-31', 'yesterday', '2026-07']) expect(await names({ from: nonsense, to: nonsense })).toHaveLength(4)
  })
})

test('the log names the people an event is about, but not the owner of anonymous work', async () => {
  const course = await t.make.course({ title: 'Biology' })
  const student = await t.make.student(course, { name: 'Stella Star' })
  const essay = await t.make.assignment({ course_id: course.id, title: 'Blind essay' }, { blind: true })
  const submission = await t.make.submission({ activity_id: essay.id, user_id: student.id })
  const group = await Promise.all(Array.from({ length: 12 }, (_, i) => t.make.user({ name: `Person ${String(i).padStart(2, '0')}` })))
  await happened('submission.returned', { course_id: course.id, subject: ['submission', submission.id], user_id: admin.id })
  await happened('activity.viewed', { subject: ['activity', essay.id], user_id: student.id })
  await happened('user.erased', { subject: ['user', student.id], data: { user_id: 1 } })
  await happened('backup.created', { subject: ['course', course.id], data: { people: true, size: null, kept: false, parts: ['a', 'b'] } })
  await happened('cohort.members_changed', { subject: ['cohort', 999], data: { people: [...group.map((one) => one.id), 'x'], what: 'added' }, ip_address: '10.0.0.7' })

  const rows = async () => (await api.site.logs({})).rows.reverse().map(({ who, affected, record, course, details, ip }) => ({ who, affected, record, course, details, ip }))
  const none = { who: 'System', affected: null, record: null, course: null, details: [], ip: null }
  const [returned, ...others] = await rows()
  expect(returned).toEqual({ ...none, who: 'Ada Admin', affected: 'Name hidden', record: 'Submission: Blind essay', course: 'Biology' })
  expect(others).toEqual([
    { ...none, who: 'Stella Star', record: 'Activity: Blind essay' },
    { ...none, affected: 'Stella Star' },
    { ...none, record: 'Course: Biology', details: ['People: yes', 'Size: empty', 'Kept: no', 'Parts: ["a","b"]'] },
    {
      ...none,
      affected: `${group
        .slice(0, 10)
        .map((one) => one.name)
        .join(', ')} and 2 more`,
      record: 'Cohort #999',
      details: ['What: added'],
      ip: '10.0.0.7',
    },
  ])

  // The names stay hidden when the assignment is deleted, and show once they were revealed.
  await t.db.updateTable('activities').set({ deleted_at: new Date() }).where('id', '=', essay.id).execute()
  expect((await rows())[0]?.affected).toBe('Name hidden')
  await t.db.updateTable('assignments').set({ revealed_at: new Date() }).where('activity_id', '=', essay.id).execute()
  expect((await rows())[0]?.affected).toBe('Stella Star')
})

/** One of each kind that the code of the program logs. */
test('every kind of thing can be named', async () => {
  const course = await t.make.course()
  const user_id = (await t.make.user({ name: 'Stella Star' })).id
  const made = {
    cohort: await t.make.cohort({ name: 'N' }),
    profile_field: await t.make.profileField({ name: 'N' }),
    policy: await t.make.sitePolicy({ title: 'N', status: 'draft' }),
    data_request: await t.make.dataRequest({ user_id }),
    category: await t.make.category({ name: 'N' }),
    enrolment: await t.make.enrolment({ course_id: course.id, user_id }),
    enrolment_method: await t.make.enrolmentMethod({ course_id: course.id, name: 'N' }),
    group: await t.make.group({ course_id: course.id, name: 'N' }),
    grouping: await t.make.grouping({ course_id: course.id, name: 'N' }),
    section: await t.make.section({ course_id: course.id, title: 'N' }),
    discussion: await t.make.discussion({ activity_id: (await t.make.forum({ course_id: course.id })).id, title: 'N' }),
    grade_item: await t.make.gradeItem({ course_id: course.id, title: 'N' }),
    grade_category: await t.make.gradeCategory({ course_id: course.id, name: 'N' }),
    scale: await t.make.scale({ name: 'N' }),
    outcome: await t.make.outcome({ name: 'N' }),
    file: await t.make.file({ name: 'N' }),
    badge: await t.make.badge({ name: 'N' }),
    lti_tool: await t.make.ltiTool({ name: 'N' }),
    book_chapter: await t.make.bookChapter({ title: 'N' }),
    wiki_page: await t.make.wikiPage({ title: 'N' }),
    workshop_submission: await t.make.workshopSubmission({ title: 'N' }),
  }
  for (const [kind, { id }] of Object.entries(made)) await happened('thing.changed', { subject: [kind, id] })
  await t.make.assignment({ course_id: course.id })
  const item = await t.db.selectFrom('grade_items').select('id').where('activity_id', 'is not', null).executeTakeFirstOrThrow()
  const nameless = {
    quiz_attempt: await t.make.quizAttempt({ user_id }),
    post: await t.make.post({ user_id }),
    grade: await t.make.grade({ user_id, grade_item_id: item.id }),
    record: await t.make.record({}),
    glossary_entry: await t.make.glossaryEntry({}),
    lesson_attempt: await t.make.lessonAttempt({}),
  }
  for (const [kind, { id }] of Object.entries(nameless)) await happened('work.changed', { subject: [kind, id] })

  const { rows } = await api.site.logs({ event: 'thing.changed' })
  expect(rows.filter((row) => row.affected === null).map((row) => row.record?.split(': ')[1])).toEqual(Array(19).fill('N'))
  expect(rows.filter((row) => row.affected !== null).map((row) => row.affected)).toEqual(['Stella Star', 'Stella Star'])
  const work = (await api.site.logs({ event: 'work.changed' })).rows
  // Work inside an activity has the name of the activity.
  expect(work.filter((row) => /: ./.test(row.record ?? ''))).toHaveLength(6)
  expect(work.filter((row) => row.affected === 'Stella Star')).toHaveLength(3)
})

test('more entries do not mean more questions, and come fifty at a time', async () => {
  const course = await t.make.course()
  const some = async (count: number) => {
    for (let i = 0; i < count; i++) {
      await happened('course.viewed', { subject: ['course', course.id], course_id: course.id })
      await happened('grade.changed', { data: { student_id: admin.id } })
    }
  }
  await some(1)
  const few = await queries(() => api.site.logs({}))
  await some(29)
  expect(await queries(() => api.site.logs({}))).toBe(few)
  const [first, second] = [await api.site.logs({}), await api.site.logs({ page: 2 })]
  expect([first.total, first.rows.length, second.rows.length]).toEqual([60, 50, 10])
})

test('long values are cut on the page and whole in the file', async () => {
  await happened('settings.changed', { data: { new: 'x'.repeat(1000) } })
  expect((await api.site.logs({})).rows[0]?.details).toEqual([`New: ${'x'.repeat(295)}...`])
  expect((await t.http(admin).get('/admin/audit/export')).body).toContain('x'.repeat(1000))
})

describe('the file', () => {
  test('follows the filters and cannot run formulas', async () => {
    const evil = await t.make.user({ name: '=HYPERLINK("http://evil.example")' })
    await happened('user.updated', { user_id: evil.id, data: { note: 'one;=2+3', ok: true } })
    await happened('course.viewed')
    const answer = await t.http(admin).get('/admin/audit/export?event=user.updated&page=2')
    expect(answer.headers).toMatchObject({
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': "attachment; filename*=UTF-8''logs-2026-07-10.csv",
      'cache-control': 'private, no-store',
    })
    const [head, row, ...rest] = answer.body.split('\n')
    expect(head).toMatch(/^\ufeff"?Time \(UTC\)"?,"?Who"?,"?Affected people"?,"?Event"?,"?Record"?,"?Course"?,"?Details"?,"?IP address"?$/)
    expect(row).toContain('2026-07-10 10:00:00')
    expect(row).toContain(`,"'=HYPERLINK(""http://evil.example"")",`)
    expect(row).toContain(`"Note: one;'=2+3; Ok: yes"`)
    expect(rest).toEqual([''])
    // Who took the log away stands in the log, and more than one value for a filter is none.
    expect((await t.http(admin).get('/admin/audit/export?event=user.updated&event=x')).body).toContain('Logs downloaded')
  })

  test('has every entry, also of more than one read', async () => {
    await t.db
      .insertInto('audit_events')
      .values(Array.from({ length: 1201 }, () => ({ name: 'course.viewed', created_at: new Date() })))
      .execute()
    const answer = await t.http(admin).get('/admin/audit/export?event=course.viewed')
    expect(answer.body.trimEnd().split('\n')).toHaveLength(1202)
  })
})
