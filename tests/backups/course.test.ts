import { existsSync, readdirSync, truncateSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { sql } from 'kysely'
import { beforeEach, expect, test, vi } from 'vitest'
import { config } from '../../server/config.ts'
import { inTransaction } from '../../server/core/context.ts'
import * as core from '../../server/core/files.ts'
import { files } from '../../server/core/files.ts'
import { BadBackup, openArchive } from '../../server/modules/backups/archive.ts'
import { kindOf, tablesOf } from '../../server/modules/backups/tables.ts'
import { type Kit, makeKit } from '../kit/index.ts'
import { forge, manifest, pack, rowsIn, unpack, zipOf } from './kit.ts'

let t: Kit
beforeEach(async () => {
  t = await makeKit()
})

const activitiesOf = async (courseId: number) =>
  new Map(
    (await t.db.selectFrom('activities').selectAll().where('course_id', '=', courseId).where('deleted_at', 'is', null).orderBy('id').execute()).map((row) => [row.title, row]),
  )
const text = async (activityId: number) => (await t.db.selectFrom('pages').select('body').where('activity_id', '=', activityId).executeTakeFirstOrThrow()).body
const page = (id: number, title: string, name = 'page') => ({ id, course_id: 1, section_id: 5, type: name, title, position: 1 })
const [course, section] = [
  { id: 1, title: 'x', code: 'x', format: 'sections' },
  { id: 5, course_id: 1, title: 'S', position: 1 },
]

/** Tables that lead to a course and stay out of its backup on purpose. */
const leftOut = [
  ...['audit_events', 'backups', 'badge_awards', 'badges', 'calendar_subscriptions', 'conversation_members', 'conversations', 'course_copies'],
  ...[
    'course_meta_links',
    'course_user_flags',
    'discussion_stars',
    'enrolment_methods',
    'feedback_templates',
    'messages',
    'post_reads',
    'question_favourites',
    'quiz_questions',
    'recent_items',
  ],
]

test('every table of a course is in a backup or left out on purpose', async () => {
  const tables = (await tablesOf(t.ctx, true)).map((table) => table.name)
  const { rows } = await sql<{ name: string }>`select distinct conrelid::regclass::text as name from pg_constraint
    where contype = 'f' and connamespace = 'public'::regnamespace and confrelid::regclass::text = any(${tables}) and conrelid::regclass::text <> all(${tables}) order by 1`.execute(
    t.db,
  )
  expect(rows.map((row) => row.name).filter((name) => !leftOut.includes(name))).toEqual([])
})

test('no id from a file is taken as it is', async () => {
  // Not an id of another table, or put right by restore-course.ts.
  const fine = [
    'courses.id_number',
    'groups.id_number',
    'groupings.id_number',
    'grade_items.id_number',
    'questions.id_number',
    'question_categories.id_number',
    'activities.id_number',
  ]
  const fixed = ['sections.id_number', 'lti_tools.client_id', 'enrolments.method_id', 'submissions.confirmed_by', 'record_sets.sort_by', 'file_resources.show_type']
  const suspect = (await tablesOf(t.ctx, true)).flatMap(({ name, columns, links }) =>
    [...columns.keys()]
      .filter((column) => column !== 'id' && !links.has(column) && /_(id|by|type)$|^(path|disk)$|password|secret|token/.test(column))
      .map((column) => `${name}.${column}`),
  )
  expect(suspect.filter((column) => ![...fine, ...fixed].includes(column))).toEqual([])
})

test('files hang on what they belong to: every kind of thing with files is found by its table', async () => {
  const names = (await tablesOf(t.ctx, true)).map((table) => kindOf(table.name))
  for (const kind of ['course', 'section', 'activity', 'submission', 'grade', 'post', 'book_chapter', 'glossary_entry', 'record', 'question', 'wiki_page', 'workshop_submission'])
    expect(names).toContain(kind)
})

test('without people there is no name in it, and passwords never leave', async () => {
  const original = await t.make.course({ title: 'Astronomy', enrolment_key: 'join-us-123' })
  const student = await t.make.student(original)
  const essay = await t.make.assignment({ course_id: original.id })
  await t.make.quiz({ course_id: original.id }, { password: 'open-sesame' })
  await t.make.submission({ activity_id: essay.id, user_id: student.id, body: 'Three evenings.' })
  const administrator = await t.make.administrator()
  await files.write(await t.ctxOf(student), { to: ['activity', essay.id], collection: 'text', name: 'a.txt', content: Buffer.from('Some notes.'), by: student.id })

  for (const people of [false, true]) {
    const file = await pack(t, original, { people })
    const archive = await openArchive(file)
    let all = ''
    for (const table of [...(await tablesOf(t.ctx, true)).map((table) => table.name), 'users', 'files']) for await (const rows of archive.rows(table)) all += JSON.stringify(rows)
    await archive.close()
    for (const word of ['join-us-123', 'open-sesame', 'enrolment_key', '"password"']) expect(all).not.toContain(word)
    expect(all).toContain('Astronomy')
    for (const word of [student.email, 'Three evenings.']) expect(all.includes(word)).toBe(people)
    if (people) continue
    expect((await rowsIn(file, 'files')).map((row) => row.uploaded_by)).toEqual([null])

    const { copy } = await unpack(t, file, administrator)
    expect(copy.enrolment_key).toBeNull()
    expect(await t.db.selectFrom('enrolments').select('id').where('course_id', '=', copy.id).execute()).toEqual([])
    const [again] = await t.db
      .selectFrom('files')
      .select('uploaded_by')
      .where('attachable_id', '=', [...(await activitiesOf(copy.id)).values()][0]?.id ?? 0)
      .execute()
    expect(again?.uploaded_by).toBe(administrator.id)
  }
})

test('without grades the work comes back unmarked', async () => {
  const original = await t.make.course()
  const [student, administrator] = [await t.make.student(original), await t.make.administrator()]
  const essay = await t.make.assignment({ course_id: original.id })
  await t.make.submission({ activity_id: essay.id, user_id: student.id, status: 'marked', held_points: 5, held_feedback: 'Secret remark', workflow_state: 'released' })
  const item = await t.db.selectFrom('grade_items').select('id').where('activity_id', '=', essay.id).executeTakeFirstOrThrow()
  await t.make.grade({ grade_item_id: item.id, user_id: student.id, points: 7 })

  const file = await pack(t, original, { grades: false })
  expect([...(await rowsIn(file, 'grades')), ...(await rowsIn(file, 'grading_results'))]).toEqual([])
  const { copy } = await unpack(t, file, administrator)
  const work = t.db.selectFrom('submissions').innerJoin('activities', 'activities.id', 'activity_id').where('course_id', '=', copy.id)
  expect(await work.select(['submissions.status', 'held_points', 'held_feedback', 'workflow_state', 'submissions.user_id']).execute()).toEqual([
    { status: 'submitted', held_points: null, held_feedback: null, workflow_state: 'not_marked', user_id: student.id },
  ])
  const grades = t.db.selectFrom('grades').innerJoin('grade_items', 'grade_items.id', 'grade_item_id').where('course_id', '=', copy.id)
  expect(await grades.select('grades.id').execute()).toEqual([])
})

test('people without an account are left out, and nobody gets an account', async () => {
  const original = await t.make.course()
  const [stays, moves, unsure, administrator] = [await t.make.student(original), await t.make.student(original), await t.make.student(original), await t.make.administrator()]
  const file = await pack(t, original)
  await t.db.updateTable('users').set({ email: 'moved@noodle.test' }).where('id', '=', moves.id).execute()
  // Nobody has confirmed this address, so it can belong to somebody else.
  await t.db.updateTable('users').set({ email_verified_at: null, first_login_at: new Date() }).where('id', '=', unsure.id).execute()
  const people = async () => (await t.db.selectFrom('users').select('id').execute()).length
  const before = await people()

  const { copy, notes } = await unpack(t, file, administrator)
  expect(notes.missing_people).toBe(2)
  expect(await people()).toBe(before)
  const inCopy = (id: number) => t.db.selectFrom('enrolments').select(['user_id', 'method']).where('course_id', '=', id).execute()
  expect(await inCopy(copy.id)).toEqual([{ user_id: stays.id, method: 'manual' }])
  expect(await inCopy((await unpack(t, file, administrator, false)).copy.id)).toEqual([])
})

test('restrictions and addresses in texts follow the new ids', async () => {
  const [administrator, original] = [await t.make.administrator(), await t.make.course()]
  const part = await t.make.section({ course_id: original.id })
  const group = await t.make.group({ course_id: original.id, name: 'Blue' })
  const inPart = { course_id: original.id, section_id: part.id }
  const first = await t.make.page({ ...inPart, title: 'First', completion_rule: 'viewed' })
  const restrict = (group: number) => ({
    must: true,
    match: 'all',
    show: true,
    conditions: [
      { type: 'completion', activity_id: first.id, state: 'complete', show: true },
      { type: 'group', group_id: group, show: false },
    ],
  })
  const second = await t.make.page({ ...inPart, title: 'Second', availability: restrict(group.id) as never })
  await t.make.page({ ...inPart, title: 'Broken', availability: restrict(99_999) as never })
  const criteria = { match: 'all', activities: { match: 'all', ids: [first.id] } }
  await t.db
    .updateTable('courses')
    .set({ completion_criteria: JSON.stringify(criteria) })
    .where('id', '=', original.id)
    .execute()
  const picture = await files.write(await t.ctxOf(administrator), {
    to: ['activity', second.id],
    collection: 'text',
    name: 'map.txt',
    content: Buffer.from('A map.'),
    by: administrator.id,
  })
  const body = (file: number, activity: number) => `![Map](/files/${file}) and [first](/activities/${activity}), not https://example.com/files/${picture.id}`
  await t.db
    .updateTable('pages')
    .set({ body: body(picture.id, first.id) })
    .where('activity_id', '=', second.id)
    .execute()

  const { copy, notes } = await unpack(t, await pack(t, original, { people: false }), administrator, false)
  const now = await activitiesOf(copy.id)
  const [one, two, broken] = [now.get('First'), now.get('Second'), now.get('Broken')]
  const newGroup = await t.db.selectFrom('groups').select('id').where('course_id', '=', copy.id).executeTakeFirstOrThrow()
  expect(two?.availability).toMatchObject({ conditions: [{ activity_id: one?.id }, { group_id: newGroup.id }] })
  expect(two?.is_visible).toBe(true)
  expect(copy.completion_criteria).toEqual({ match: 'all', activities: { match: 'all', ids: [one?.id] } })
  // A restriction that no longer means anything must not open the activity to everybody.
  expect(notes).toMatchObject({ check: ['Broken'], checks: 1 })
  expect(broken?.is_visible).toBe(false)

  const file = await t.db
    .selectFrom('files')
    .selectAll()
    .where('attachable_type', '=', 'activity')
    .where('attachable_id', '=', two?.id ?? 0)
    .executeTakeFirstOrThrow()
  expect(await text(two?.id ?? 0)).toBe(body(file.id, one?.id ?? 0))
  expect(file.path).not.toBe(picture.path)
  expect(existsSync(core.onDisk(file.path))).toBe(true)
})

test('answers to a feedback come back whatever their form', async () => {
  const original = await t.make.course()
  const activity = await t.make.feedback({ course_id: original.id })
  const item = await t.make.feedbackItem({ activity_id: activity.id, type: 'text' })
  for (const [index, value] of [`See /activities/${activity.id}`, 4, ['a', 'b']].entries()) {
    const response = await t.make.feedbackResponse({ activity_id: activity.id, number: index + 1 })
    await sql`insert into feedback_answers (feedback_response_id, feedback_item_id, value) values (${response.id}, ${item.id}, ${JSON.stringify(value)})`.execute(t.db)
  }
  const { copy } = await unpack(t, await pack(t, original), await t.make.administrator())
  const [again] = (await activitiesOf(copy.id)).values()
  const answers = await t.db.selectFrom('feedback_answers').select('value').where('feedback_item_id', '<>', item.id).orderBy('id').execute()
  expect(answers.map((answer) => answer.value)).toEqual([`See /activities/${again?.id}`, 4, ['a', 'b']])
})

test('a file of Noodle 1 is read: 0 and 1 for no and yes, and dates without a zone', async () => {
  const file = await forge({
    courses: [{ ...course, completion_criteria: '{"match":"any","activities":null,"date":"2026-05-01 10:00:00","grade":"60","self":true}', starts_at: '2026-01-05 09:00:00' }],
    sections: [section],
    activities: [{ ...page(7, 'Hello'), is_visible: 1, completion_rule: 'none' }],
    pages: [{ activity_id: 7, body: 'Text' }],
  })
  const { copy, notes } = await unpack(t, file, await t.make.administrator())
  expect(notes).toEqual({ missing_people: 0, missing_files: 0, check: [], checks: 0 })
  expect(copy.completion_criteria).toEqual({ match: 'any', date: '2026-05-01T10:00:00Z', grade: 60, self: true })
  expect(copy.starts_at).toEqual(new Date('2026-01-05T09:00:00Z'))
  expect((await activitiesOf(copy.id)).get('Hello')?.is_visible).toBe(true)
})

test('a forged file cannot reach anything else', async () => {
  const [manager, victim, outsider] = [await t.make.manager(), await t.make.course({ title: 'Untouched' }), await t.make.user()]
  const theirs = await t.make.section({ course_id: victim.id })
  const file = await forge(
    {
      courses: [{ ...course, id: 50, is_published: 1, self_enrolment: 1, category_id: 999, enrolment_key: 'abc' }],
      sections: [{ ...section, course_id: victim.id, title: 'Mine' }],
      activities: [{ ...page(7, 'Smuggled'), course_id: victim.id, section_id: theirs.id }, page(8, 'Unknown type', 'made_up')],
      calendar_events: [{ id: 1, type: 'site', title: 'For all', user_id: outsider.id, course_id: null, starts_at: '2026-01-01 00:00:00' }],
      users: [
        { id: 1, name: 'A', email: outsider.email, site_role: 'admin' },
        { id: 2, name: 'New', email: 'new@example.com', site_role: 'admin' },
      ],
      enrolments: [
        { id: 1, course_id: 1, user_id: 1, role: 'student', status: 'active', method: 'sync', method_id: 44 },
        { id: 2, course_id: 1, user_id: 99, role: 'teacher', status: 'active' },
      ],
      files: [
        { id: 1, attachable_type: 'user', attachable_id: 1, collection: 'private', name: 'note.txt' },
        { id: 1, attachable_type: 'course', attachable_id: victim.id, collection: 'cover', name: 'note.txt' },
      ],
    },
    { 'files/1': 'hello' },
  )

  const { copy, notes } = await unpack(t, file, manager)
  expect(copy).toMatchObject({ is_published: false, self_enrolment: false, enrolment_key: null })
  expect(notes).toMatchObject({ check: ['Unknown type'], missing_people: 1 })
  expect((await t.db.selectFrom('sections').select('id').where('course_id', '=', victim.id).execute()).map((row) => row.id)).toEqual([theirs.id])
  expect(await t.db.selectFrom('activities').select('title').where('deleted_at', 'is', null).execute()).toEqual([])
  expect(await t.db.selectFrom('files').select('id').execute()).toEqual([])
  expect(await t.db.selectFrom('calendar_events').select(['type', 'course_id']).execute()).toEqual([{ type: 'course', course_id: copy.id }])
  expect(await t.db.selectFrom('enrolments').select(['user_id', 'method', 'method_id']).where('course_id', '=', copy.id).execute()).toEqual([
    { user_id: outsider.id, method: 'manual', method_id: null },
  ])
  expect(await t.db.selectFrom('users').select('site_role').where('id', '=', outsider.id).executeTakeFirst()).toEqual({ site_role: 'member' })
  expect(await t.db.selectFrom('users').select('id').where('email', '=', 'new@example.com').execute()).toEqual([])
})

test('bad values stop the restore and leave nothing, no file either', async () => {
  const administrator = await t.make.administrator()
  const link = page(8, 'L', 'link')
  const good = { courses: [course], sections: [section], activities: [link], links: [{ activity_id: 8, url: 'https://example.com' }] }
  const cases = {
    'a script as an address': { ...good, links: [{ activity_id: 8, url: 'javascript:alert(1)' }] },
    'an unknown course format': { courses: [{ ...course, format: '../../x' }] },
    'a list where text belongs': { courses: [{ ...course, summary: ['a'] }] },
    'an unknown completion rule': { ...good, activities: [{ ...link, completion_rule: 'O:8:"stdClass":0:{}' }] },
    'a day that does not exist': { courses: [{ ...course, starts_at: '2026-02-31 00:00:00' }] },
    'a title that is too long': { courses: [course], sections: [{ ...section, title: 'x'.repeat(5000) }] },
    'a number that is too large': { courses: [course], sections: [{ ...section, position: 10 ** 15 }] },
    'no course': {},
  }
  for (const [what, tables] of Object.entries(cases)) {
    await expect(unpack(t, await forge(tables), administrator), what).rejects.toThrow(BadBackup)
    expect(await t.db.selectFrom('courses').select('id').execute(), what).toEqual([])
  }

  // The course is there and its file, and then something goes wrong.
  const file = await forge({ ...good, files: [{ id: 1, attachable_type: 'activity', attachable_id: 8, collection: 'text', name: 'note.txt' }] }, { 'files/1': 'hello' })
  const inside = () => readdirSync(config.storage, { recursive: true }).filter((name) => !String(name).startsWith('test'))
  const before = inside()
  const archive = await openArchive(file)
  const ctx = await t.ctxOf(administrator)
  const { restoreCourse } = await import('../../server/modules/backups/restore-course.ts')
  const cutOff = inTransaction(ctx, async (ctx) => {
    await restoreCourse(ctx, archive, { title: 'x', code: 'x', category_id: (await t.make.category()).id }, true)
    expect(await ctx.db.selectFrom('files').select('id').execute()).toHaveLength(1)
    throw new Error('The power went away.')
  })
  await expect(cutOff).rejects.toThrow('The power went away.')
  await archive.close()
  expect(inside().filter((name) => !before.includes(name) && path.extname(String(name)) !== '')).toEqual([])
  expect(await t.db.selectFrom('courses').select('id').execute()).toEqual([])
})

test('other zip files are refused', async () => {
  const whole = { 'manifest.json': JSON.stringify(manifest), 'data/courses.jsonl': '' }
  await (await openArchive(await zipOf(whole))).close()
  const cases = {
    'climbs out of its folder': { ...whole, 'files/../../evil.js': 'x' },
    'holds a program': { ...whole, 'shell.js': 'x' },
    'has no manifest': { 'data/courses.jsonl': '' },
    'comes from a later version': { ...whole, 'manifest.json': JSON.stringify({ ...manifest, version: 2 }) },
    'is of another program': { ...whole, 'manifest.json': '{"name":"other"}' },
  }
  for (const [what, files] of Object.entries(cases)) await expect(openArchive(await zipOf(files)), what).rejects.toThrow(BadBackup)

  const file = await zipOf({ ...whole, 'data/sections.jsonl': 'no json\n' })
  await expect(rowsIn(file, 'sections')).rejects.toThrow('This file is damaged')
  truncateSync(file, 200)
  await expect(openArchive(file)).rejects.toThrow('This is not a Noodle course backup.')
  writeFileSync(file, 'hello')
  await expect(openArchive(file)).rejects.toThrow('This is not a Noodle course backup.')
})

test('a backup holds one moment, although somebody moves an activity meanwhile', async () => {
  const original = await t.make.course()
  const moved = await t.make.page({ course_id: original.id, title: 'Moved meanwhile' })
  // Somebody else is quicker, between the sections and the activities.
  const tables = await import('../../server/modules/backups/tables.ts')
  const real = tables.tablesOf
  const spy = vi.spyOn(tables, 'tablesOf').mockImplementation(async (ctx, people) => {
    const all = await real(ctx, people)
    const other = await t.make.section({ course_id: original.id, position: 9 })
    await t.db.updateTable('activities').set({ section_id: other.id }).where('id', '=', moved.id).execute()
    return all
  })
  const file = await pack(t, original)
  spy.mockRestore()
  const sections = (await rowsIn(file, 'sections')).map((row) => row.id)
  const [activity] = await rowsIn(file, 'activities')
  expect(activity).toMatchObject({ id: moved.id, title: 'Moved meanwhile', section_id: moved.section_id })
  expect(sections).toContain(activity?.section_id)
  expect((await rowsIn(file, 'pages')).map((row) => row.activity_id)).toEqual([moved.id])
})
