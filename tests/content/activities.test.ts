import { beforeEach, expect, test } from 'vitest'
import { makeScene, type Scene, wrong } from '../resources/scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const settings = { body: 'Text', image: null, image_alt: '', show_title: true, show_description: true, show_modified: true }
const staff = { teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
const teacher = () => s.t.as(s.teacher).content
const change = (table: 'activities' | 'courses', id: number, set: Record<string, unknown>) => s.t.db.updateTable(table).set(set).where('id', '=', id).execute()

test('who may add and change an activity', async () => {
  const activity = await s.add('page', settings)
  const place = { courseId: s.course.id, sectionId: s.section.id, type: 'page' }
  const readers = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403 } as const
  await s.expectRights((api) => api.content.newForm(place), { ...readers, ...staff })
  await s.expectRights((api) => api.content.create({ courseId: s.course.id, type: 'page', ...s.form(settings) }), { ...readers, ...staff })
  await s.expectRights((api) => api.content.editForm({ activityId: activity.id }), { ...readers, ...staff })
  await s.expectRights((api) => api.content.change({ activityId: activity.id, ...s.form(settings) }), { ...readers, ...staff })

  // Of what they may not see, students do not hear that it is there.
  await change('activities', activity.id, { is_visible: false })
  await expect(s.t.as(s.student).content.editForm({ activityId: activity.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('who may see an activity and the page of its course', async () => {
  const { id } = await s.add('page', settings, { completion_rule: 'manual' })
  const members = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', ...staff } as const
  await s.expectRights((api) => api.content.course({ courseId: s.course.id }), members)
  await s.expectRights((api) => api.core.activity({ activityId: id }), members)
  await s.expectRights((api) => api.content.activity({ activityId: id }), members)
  await s.expectRights((api) => api.content.view({ activityId: id }), members)
  // Staff have nothing to finish.
  await s.expectRights((api) => api.content.tick({ activityId: id, done: true }), { ...members, assistant: 403, teacher: 403, manager: 403, administrator: 403 })

  await change('activities', id, { deleted_at: new Date() })
  await expect(s.t.as(s.teacher).core.activity({ activityId: id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await change('courses', s.course.id, { deleted_at: new Date() })
  await expect(teacher().course({ courseId: s.course.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('a teacher whose time in the course is over adds nothing', async () => {
  await s.t.db
    .updateTable('enrolments')
    .set({ ends_at: new Date(Date.now() - 60_000) })
    .where('user_id', '=', s.teacher.id)
    .execute()
  await expect(teacher().create({ courseId: s.course.id, type: 'page', ...s.form(settings) })).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/) })
})

test('dates are in the time zone of the teacher and in order', async () => {
  await s.t.db.updateTable('users').set({ timezone: 'Asia/Dhaka' }).where('id', '=', s.teacher.id).execute()
  const dates = (opens_at: string, due_at: string) => ({ courseId: s.course.id, type: 'page', ...s.form(settings), opens_at, due_at })
  const { id } = await teacher().create(dates('2026-03-01T09:00', '2026-03-08T17:30'))
  expect((await s.reload({ id })).opens_at).toEqual(new Date('2026-03-01T03:00:00Z'))
  await expect(teacher().create(dates('2026-03-08T09:00', '2026-03-01T09:00'))).rejects.toMatchObject(wrong({ due_at: 'The due date must be after the opening date.' }))
})

test('an activity stays inside its course', async () => {
  const activity = await s.add('page', settings)
  const other = await s.t.make.section()
  const second = await s.t.make.section({ course_id: s.course.id })
  const save = (section_id: number) => teacher().change({ activityId: activity.id, ...s.form(settings), section_id })
  await save(second.id)
  expect((await s.reload(activity)).section_id).toBe(second.id)
  await expect(save(other.id)).rejects.toMatchObject({ cause: { fields: { section_id: expect.any(String) } } })
  await expect(teacher().newForm({ courseId: s.course.id, sectionId: other.id, type: 'page' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(teacher().newForm({ courseId: s.course.id, sectionId: s.section.id, type: 'nothing' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('the course page tells a student what is there and what is done', async () => {
  const first = await s.add('page', settings, { title: 'High water', completion_rule: 'viewed', intro: 'Twice a day.', show_description: true })
  const hidden = await s.add('page', settings, { title: 'Answers', is_visible: false })
  const page = async (person = s.student) => {
    const { progress, sections } = await s.t.as(person).content.course({ courseId: s.course.id })
    return { progress, activities: sections.flatMap((section) => section.activities) }
  }
  expect(await page()).toMatchObject({
    progress: { completed: 0, tracked: 1 },
    activities: [{ id: first.id, title: 'High water', intro: 'Twice a day.', link: { url: `/activities/${first.id}`, isPage: true }, completion: { done: false } }],
  })
  const forTeacher = await page(s.teacher)
  expect(forTeacher.activities.map(({ id, isVisible }) => [id, isVisible])).toEqual([
    [first.id, true],
    [hidden.id, false],
  ])

  await s.t.as(s.student).content.view({ activityId: first.id })
  expect(await page()).toMatchObject({ progress: { completed: 1, tracked: 1 }, activities: [{ completion: { done: true } }] })
})

test('a student ticks an activity and takes it back', async () => {
  const { id } = await s.add('page', settings, { completion_rule: 'manual' })
  const student = s.t.as(s.student).content
  for (const done of [true, false]) {
    await student.tick({ activityId: id, done })
    expect((await student.activity({ activityId: id })).completion).toMatchObject({ canTick: true, done })
  }
})

test('core.activity gives a page its frame', async () => {
  const { id } = await s.add('page', settings)
  const start = await s.t.as(s.teacher).core.activity({ activityId: id })
  expect(start).toMatchObject({
    title: 'Tides',
    isVisible: true,
    type: { key: 'page', label: 'Page', icon: 'document-text', category: 'resource', missing: false },
    course: { id: s.course.id, code: 'AS1' },
    section: { id: s.section.id },
    isStaff: true,
    canEdit: true,
  })
  expect(start.tabs.length).toBeGreaterThan(0)
  expect(await s.t.as(s.student).core.activity({ activityId: id })).toMatchObject({ isStaff: false, canEdit: false, tabs: [] })
  // An add-on that is turned off leaves its activities behind.
  const lost = await s.t.make.activity({ course_id: s.course.id, type: 'poll_vote' })
  expect((await s.t.as(s.teacher).core.activity({ activityId: lost.id })).type).toMatchObject({ key: 'poll_vote', missing: true })
})

test('the form opens for every type that can be added', async () => {
  const { offered } = await teacher().tools({ courseId: s.course.id })
  expect(offered.length).toBeGreaterThan(10)
  for (const { key, label } of offered) {
    const form = await teacher().newForm({ courseId: s.course.id, sectionId: s.section.id, type: key })
    expect(form).toMatchObject({
      type: { key, label },
      title: null,
      values: { section_id: s.section.id },
      restrictions: { types: expect.any(Array) },
      isSubsection: key === 'subsection',
    })
  }
})

test('the form says how many students a new rule touches, and only where the course tracks completion', async () => {
  const { id } = await s.add('page', settings, { completion_rule: 'manual' })
  await s.t.as(s.student).content.tick({ activityId: id, done: true })
  expect((await teacher().editForm({ activityId: id })).completion).toMatchObject({ finished: 1, rules: expect.arrayContaining([{ value: 'manual', label: 'Mark it as done' }]) })
  await change('courses', s.course.id, { completion_enabled: false })
  expect((await teacher().editForm({ activityId: id })).completion).toBeNull()
})

test('an activity is refused before it opens and stays readable after it closes', async () => {
  const { id } = await s.add('page', settings)
  const hours = (number: number) => new Date(Date.now() + number * 3_600_000)
  const read = () => s.t.as(s.student).content.activity({ activityId: id })
  await change('activities', id, { opens_at: hours(5) })
  await expect(read()).rejects.toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining('This opens on') })
  await change('activities', id, { opens_at: hours(-5), closes_at: hours(-1) })
  expect(await read()).toMatchObject({ isClosed: true })
  // For staff nothing is closed.
  expect(await teacher().activity({ activityId: id })).toMatchObject({ isClosed: false })
})

test('the page of an activity leads to the one before and after it, when the site shows those', async () => {
  const [first, hidden, last] = [await s.add('page', settings), await s.add('page', settings, { is_visible: false }), await s.add('page', settings)]
  const around = async (person = s.student) => {
    const { previous, next } = await s.t.as(person).content.activity({ activityId: first.id })
    return [previous?.id, next?.id]
  }
  const show = (on: boolean) =>
    s.t.db
      .insertInto('settings')
      .values({ key: 'linear_navigation', value: JSON.stringify(on) })
      .onConflict((row) => row.column('key').doUpdateSet({ value: JSON.stringify(on) }))
      .execute()
  await show(true)
  expect([await around(), await around(s.teacher)]).toEqual([
    [undefined, last.id],
    [undefined, hidden.id],
  ])
  await show(false)
  expect(await around()).toEqual([undefined, undefined])
})
