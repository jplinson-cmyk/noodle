import type { KyselyPlugin } from 'kysely'
import { beforeEach, expect, test } from 'vitest'
import { content } from '../../server/modules/content/module.ts'
import { courseIndex, coursePage } from '../../server/modules/content/pages.ts'
import type { Restriction } from '../../shared/course.ts'
import { type Everybody, type Given, type Kit, makeKit, type Outcome, type Role, type Row } from '../kit/index.ts'

let t: Kit
let people: Everybody
let course: Row<'courses'>
let section: Row<'sections'>
beforeEach(async () => {
  t = await makeKit()
  course = await t.make.course({ completion_enabled: true, show_dates: true, title: 'Tides' })
  section = await t.make.section({ course_id: course.id, title: 'Week one' })
  people = await t.everybody(course)
})

const page = (user: Row<'users'> = people.student) => t.as(user).content.course({ courseId: course.id })
const index = (user: Row<'users'> = people.student) => t.as(user).content.index({ courseId: course.id })
const rows = async (user?: Row<'users'>) => (await page(user)).sections.flatMap((section) => section.activities)
const add = (given: Given<'activities'> = {}) => t.make.activity({ type: 'link', course_id: course.id, section_id: section.id, ...given })
const change = (values: object) => t.db.updateTable('courses').set(values).where('id', '=', course.id).execute()
const only = (condition: Restriction, show = true) => ({ must: true, match: 'all', show: true, conditions: [{ ...condition, show }] })
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000)

const members: Record<Role, Outcome> = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' }

test('who may see the index and close sections, and who hears of a course to join', async () => {
  await people.expectRights((api) => api.content.index({ courseId: course.id }), members)
  await people.expectRights((api) => api.content.collapse({ courseId: course.id, ids: [section.id] }), members)
  await people.expectRights((api) => api.content.star({ type: 'link', on: true }), { ...members, stranger: 'ok' })
  await expect(t.as(people.teacher).content.star({ type: 'nothing', on: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })

  const canJoin = (user: Row<'users'>, courseId = course.id) => t.as(user).content.canJoin({ courseId })
  expect([await canJoin(people.student), await canJoin(people.teacher)]).toEqual([false, false])
  // Not in the catalogue, or not there at all: the same answer.
  await change({ is_published: false })
  expect([await canJoin(people.stranger), await canJoin(people.stranger, 999_999)]).toEqual([false, false])
})

test('somebody outside a course that is in the catalogue is sent to the page to join it', async () => {
  await change({ self_enrolment: true })
  await expect(page(people.stranger)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(await t.as(people.stranger).content.canJoin({ courseId: course.id })).toBe(true)
})

test('students cannot open a course that is not published or not started', async () => {
  await change({ is_published: false })
  await expect(page()).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/) })
  expect(await page(people.teacher)).toMatchObject({ isPublished: false, isStaff: true })
  await change({ is_published: true, starts_at: inHours(5) })
  await expect(page()).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/) })
  await change({ starts_at: null, ends_at: inHours(-5) })
  expect([(await page()).hasEnded, (await page(people.teacher)).hasEnded]).toEqual([true, false])
})

test('students get no hint of hidden things, and staff see them marked', async () => {
  const secret = await t.make.section({ course_id: course.id, title: 'Secret', is_visible: false })
  await add({ title: 'Inside', section_id: secret.id })
  await add({ title: 'Answers', is_visible: false })
  await add({ title: 'Closed eye', availability: only({ type: 'date', direction: 'from', at: inHours(5).toISOString(), show: true }, false) })
  for (const answer of [await page(), await index()]) expect(JSON.stringify(answer)).not.toMatch(/Secret|Inside|Answers|Closed eye/)
  const seen = await page(people.assistant)
  expect(seen.sections.map(({ title, isVisible, activities }) => [title, isVisible, activities.map((row) => [row.title, row.isVisible])])).toEqual([
    [
      'Week one',
      true,
      [
        ['Answers', false],
        ['Closed eye', true],
      ],
    ],
    ['Secret', false, [['Inside', true]]],
  ])
})

test('an activity that is restricted or not open yet has reasons or a date, and no link or description', async () => {
  const locked = only({ type: 'date', direction: 'from', at: '2099-01-01T00:00:00Z', show: true })
  await add({ title: 'Locked', intro: 'What it is about.', show_description: true, availability: locked })
  await add({ title: 'Later', intro: 'What it is about.', show_description: true, opens_at: new Date('2099-02-01T00:00:00Z') })
  const [first, second] = await rows()
  expect(first).toMatchObject({ link: null, intro: null, isLocked: true, reasons: [expect.stringContaining('Available from')] })
  expect(second).toMatchObject({ link: null, intro: null, isLocked: false, dates: { opens_at: new Date('2099-02-01T00:00:00Z') } })
  for (const row of await rows(people.teacher)) expect(row).toMatchObject({ link: { url: expect.any(String) }, intro: 'What it is about.' })
  // The index says no more than the page.
  expect((await index()).sections[0]?.activities.map((row) => row.link)).toEqual([null, null])

  // A closed section keeps its description and everything in it to itself.
  await t.db
    .updateTable('sections')
    .set({ summary: 'The plan', availability: JSON.stringify(locked) })
    .where('id', '=', section.id)
    .execute()
  expect((await page()).sections).toMatchObject([{ title: 'Week one', isLocked: true, summary: null, activities: [], reasons: [expect.any(String)] }])
  expect((await index()).sections).toMatchObject([{ isLocked: true, isRestricted: true, activities: [] }])
})

test('progress is for students, and a personal extension takes the closed mark away', async () => {
  const task = await t.make.assignment({ course_id: course.id, section_id: section.id, completion_rule: 'submitted', due_at: inHours(-9), closes_at: inHours(-5) })
  expect(await page()).toMatchObject({ isLearner: true, progress: { completed: 0, tracked: 1 }, sections: [{ activities: [{ isClosed: true }] }] })
  expect((await page(people.teacher)).progress).toBeNull()
  await t.make.assignmentOverride({ activity_id: task.id, user_id: people.student.id, due_at: inHours(5), closes_at: inHours(6) })
  expect((await rows())[0]).toMatchObject({ isClosed: false })
  expect((await rows(people.otherStudent))[0]).toMatchObject({ isClosed: true })
})

test('the settings of the course turn completion and dates off', async () => {
  await add({ completion_rule: 'manual', due_at: inHours(5) })
  expect((await rows())[0]).toMatchObject({ completion: { learner: true, done: false }, dates: { due_at: expect.any(Date) } })
  await change({ completion_enabled: false, show_dates: false })
  expect((await rows())[0]).toMatchObject({ completion: null, dates: null })
  expect((await page()).progress).toBeNull()
})

test('weekly sections are named by their dates, and this week stands out', async () => {
  await t.at('2026-03-10 12:00')
  await change({ format: 'weekly', starts_at: new Date('2026-03-02T00:00:00Z') })
  await t.db.updateTable('sections').set({ title: '' }).where('id', '=', section.id).execute()
  await t.make.section({ course_id: course.id, title: '' })
  const answer = await page()
  expect(answer.isWeekly).toBe(true)
  expect(answer.sections.map(({ title, isCurrent }) => [title, isCurrent])).toEqual([
    ['2 Mar - 8 Mar', false],
    ['9 Mar - 15 Mar', true],
  ])
})

test('a course of a single activity leads to it, for whoever may open it', async () => {
  const { id } = await add()
  await change({ format: 'single', format_options: JSON.stringify({ activity_id: id }) })
  expect((await page()).leadsTo).toBe(`/activities/${id}`)
  await t.db.updateTable('activities').set({ is_visible: false }).where('id', '=', id).execute()
  expect([(await page()).leadsTo, (await page(people.teacher)).leadsTo]).toEqual([null, `/activities/${id}`])
  await change({ format: 'topics', format_options: JSON.stringify({ layout: 'one' }) })
  expect(await page()).toMatchObject({ leadsTo: null, oneSection: true })
})

test('closed sections are remembered for each person, and only those of this course', async () => {
  const away = await t.make.section()
  await t.as(people.student).content.collapse({ courseId: course.id, ids: [section.id, away.id, 999_999] })
  expect([(await page()).collapsed, (await index()).collapsed, (await page(people.otherStudent)).collapsed]).toEqual([[section.id], [section.id], []])
})

test('the chooser offers what the site allows and remembers the stars', async () => {
  const teacher = t.as(people.teacher).content
  const tools = () => teacher.tools({ courseId: course.id })
  const labels = (await tools()).offered.map((type) => type.label)
  expect(labels).toEqual([...labels].sort((one, other) => one.localeCompare(other)))
  expect(labels).toEqual(expect.arrayContaining(['Page', 'URL', 'File', 'Subsection']))
  await teacher.star({ type: 'link', on: true })
  await teacher.star({ type: 'page', on: true })
  await teacher.star({ type: 'link', on: false })
  expect((await tools()).starred).toEqual(['page'])
  expect((await t.as(people.manager).content.tools({ courseId: course.id })).starred).toEqual([])

  await t.db
    .insertInto('settings')
    .values({ key: 'disabled_activity_types', value: JSON.stringify(['subsection']) })
    .execute()
  expect((await tools()).offered.map((type) => type.key)).not.toContain('subsection')
  await expect(teacher.addSubsection({ sectionId: section.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('what a teacher marked as done stays, and the student hears why', async () => {
  const { id } = await add({ completion_rule: 'manual' })
  await t.make.activityCompletion({ activity_id: id, user_id: people.student.id, set_by: people.teacher.id })
  await expect(t.as(people.student).content.tick({ activityId: id, done: false })).rejects.toMatchObject({
    code: 'CONFLICT',
    message: 'Your teacher marked this as done, so only they can change it.',
  })
  expect((await rows())[0]).toMatchObject({ completion: { done: true } })
})

test('the number of questions to the database does not grow with the course', async () => {
  const count = async (work: typeof coursePage | typeof courseIndex, user: Row<'users'>) => {
    let asked = 0
    const counter: KyselyPlugin = {
      transformQuery({ node }) {
        asked++
        return node
      },
      transformResult: async ({ result }) => result,
    }
    const ctx = await t.ctxOf(user)
    await work({ ...ctx, db: ctx.db.withPlugin(counter) }, course)
    return asked
  }
  const all = async () => [await count(coursePage, people.student), await count(courseIndex, people.student), await count(coursePage, people.teacher)]
  // Without forums: what is new in them is counted by their own module, with one question for each forum.
  const fill = async (sections: number) => {
    for (let nth = 0; nth < sections; nth++) {
      const { id: section_id } = await t.make.section({ course_id: course.id })
      const waits = await add({ section_id, completion_rule: 'manual' })
      await t.make.assignment({ course_id: course.id, section_id, completion_rule: 'submitted', due_at: inHours(5) })
      await t.make.fileActivity({ course_id: course.id, section_id, availability: only({ type: 'completion', activity_id: waits.id, state: 'complete', show: true }) })
    }
  }
  await fill(1)
  const small = await all()
  await fill(8)
  expect(await all()).toEqual(small)
})

test('completions go with the backup, the own data and the reset of a course', async () => {
  const [first, second] = [await add({ title: 'High water', completion_rule: 'manual' }), await add({ completion_rule: 'manual', deleted_at: new Date() })]
  const elsewhere = await t.make.activityCompletion({ user_id: people.student.id })
  await t.as(people.student).content.tick({ activityId: first.id, done: true })
  await t.make.activityCompletion({ activity_id: second.id, user_id: people.otherStudent.id })
  await t.db.updateTable('enrolments').set({ completed_at: new Date() }).where('course_id', '=', course.id).execute()

  expect(await content.ownData?.(t.ctx, people.student.id)).toMatchObject({ completed_activities: [{ activity: expect.any(String) }, { course: 'Tides', activity: 'High water' }] })
  expect(content.contentTables).toEqual({ sections: ['courses', 'course_id'], activities: ['sections', 'section_id'] })
  expect(content.peopleTables).toEqual({ activity_completions: ['activities', 'activity_id'] })

  await content.resets?.[0]?.run(t.ctx, course)
  expect(await t.db.selectFrom('activity_completions').select('id').execute()).toEqual([{ id: elsewhere.id }])
  expect(await t.db.selectFrom('enrolments').select('id').where('course_id', '=', course.id).where('completed_at', 'is not', null).execute()).toEqual([])
})
