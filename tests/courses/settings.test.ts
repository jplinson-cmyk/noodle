import { beforeEach, expect, test } from 'vitest'
import { day, forbidden, inDays, makeScene, notFound, png, type Scene, settingsOf, withKey, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const newCourse = async (changes: object = {}) => {
  const { values } = await s.t.as(s.manager).courses.newForm({ category: s.course.category_id })
  return { ...values, title: 'Tides', code: 'TIDE-1', ...changes }
}

test('a manager makes a course with its first sections and a place for announcements', async () => {
  const { t, manager } = s
  const { id } = await t.as(manager).courses.create(await newCourse({ sections: 2 }))
  const course = await s.read(id)
  expect(course).toMatchObject({ title: 'Tides', code: 'TIDE-1', is_published: false, format: 'sections', format_options: { layout: 'all', activity_id: null } })
  const sections = await t.db.selectFrom('sections').select(['id', 'position']).where('course_id', '=', id).orderBy('position').execute()
  expect(sections.map((section) => section.position)).toEqual([0, 1, 2])
  expect(await t.db.selectFrom('activities').select(['type', 'section_id']).where('course_id', '=', id).execute()).toEqual([{ type: 'forum', section_id: sections[0]?.id }])
  expect(await s.log(id)).toContain('course.created')

  // One that opens a single activity has no room for them.
  const single = await t.as(manager).courses.create(await newCourse({ code: 'TIDE-2', format: 'single', sections: 0 }))
  expect(await t.db.selectFrom('activities').select('id').where('course_id', '=', single.id).execute()).toEqual([])
})

test('a new course starts with what an administrator chose', async () => {
  const { t, manager, course } = s
  await t.at('2026-01-05 09:00')
  const form = async (category: number | null = null) => (await t.as(manager).courses.newForm({ category })).values
  expect(await form()).toMatchObject({
    category_id: null,
    is_published: false,
    starts_at: '2026-01-05T00:00',
    ends_at: null,
    sections: 4,
    completion_enabled: true,
    show_grades: true,
  })
  await s.setting({ course_default_category: course.category_id })
  await s.setting({ course_default_published: true })
  await s.setting({ course_default_show_grades: false })
  await s.setting({ course_default_completion: false })
  await s.setting({ course_default_end_after_days: 30 })
  expect(await form()).toMatchObject({ category_id: course.category_id, is_published: true, ends_at: '2026-02-04T00:00', completion_enabled: false, show_grades: false })
  const other = await t.make.category()
  expect((await form(other.id)).category_id).toBe(other.id)
  // An address can name one that is gone.
  expect((await form(999_999)).category_id).toBe(course.category_id)
})

test('without a category there is nothing to put a course in', async () => {
  const { t, manager } = s
  await t.db.deleteFrom('enrolments').execute()
  await t.db.deleteFrom('courses').execute()
  await t.db.deleteFrom('categories').execute()
  expect((await t.as(manager).courses.newForm({ category: null })).categories).toEqual([])
})

test('somebody who lost the right while the form was open makes no course', async () => {
  const { t, manager } = s
  const form = await newCourse()
  await t.db.updateTable('users').set({ site_role: 'member' }).where('id', '=', manager.id).execute()
  await expect(t.as(manager).courses.create(form)).rejects.toMatchObject(forbidden)
})

test('a mistake stands at its field', async () => {
  const { t, manager, teacher } = s
  const create = async (changes: object) => t.as(manager).courses.create(await newCourse(changes))
  const field = (name: string) => ({ code: 'BAD_REQUEST', cause: { issues: [expect.objectContaining({ path: [name] })] } })
  await expect(create({ title: ' ' })).rejects.toMatchObject(field('title'))
  await expect(create({ code: 'x'.repeat(51) })).rejects.toMatchObject(field('code'))
  await expect(create({ sections: 53 })).rejects.toMatchObject(field('sections'))
  await expect(create({ starts_at: '2030-01-02T00:00', ends_at: '2030-01-01T00:00' })).rejects.toMatchObject(field('ends_at'))
  await expect(create({ category_id: null })).rejects.toMatchObject(wrong({ category_id: 'Choose a category.' }))
  await expect(create({ category_id: 999_999 })).rejects.toMatchObject(wrong({ category_id: 'Choose a category.' }))
  await expect(create({ code: 'BIO-101' })).rejects.toMatchObject(wrong({ code: expect.stringContaining('Another course uses this short name') }))
  await s.change({ deleted_at: new Date() })
  await expect(create({ code: 'BIO-101' })).rejects.toMatchObject(wrong({ code: expect.stringContaining('Deleted courses keep theirs') }))
  await s.change({ deleted_at: null })
  await expect(create({ max_upload_mb: 3 })).rejects.toMatchObject(wrong({ max_upload_mb: expect.any(String) }))
  // One date alone is fine.
  for (const [code, dates] of [
    ['ONE', { starts_at: null, ends_at: '2030-01-01T00:00' }],
    ['TWO', { starts_at: '2030-01-01T00:00', ends_at: null }],
  ] as const)
    await create({ code, ...dates })
  expect((await s.read()).title).toBe('Marine Biology')
  await expect(t.as(teacher).courses.save(await settingsOf(s, teacher, { code: 'ONE' }))).rejects.toMatchObject(wrong({ code: expect.any(String) }))
})

test('two people who take one short name at the same moment: one of them reads why not', async () => {
  const form = await newCourse()
  const answers = await Promise.allSettled([s.t.as(s.manager).courses.create(form), s.t.as(s.manager).courses.create(form)])
  expect(answers.map((answer) => answer.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect((answers.find((answer) => answer.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject(wrong({ code: expect.any(String) }))
})

test('dates are typed in the zone of the person and kept in UTC', async () => {
  const { t, teacher } = s
  await t.db.updateTable('users').set({ timezone: 'Africa/Johannesburg' }).where('id', '=', teacher.id).execute()
  await t.as(teacher).courses.save(await settingsOf(s, teacher, { starts_at: '2030-01-10T08:00' }))
  expect((await s.read()).starts_at?.toISOString()).toBe('2030-01-10T06:00:00.000Z')
  expect((await t.as(teacher).courses.form({ courseId: s.courseId })).values.starts_at).toBe('2030-01-10T08:00')
})

test('everything on the form is kept and shown again', async () => {
  const { t, teacher, courseId } = s
  const grouping = await t.make.grouping({ course_id: courseId, name: 'Labs' })
  const activity = await t.make.page({ course_id: courseId, title: 'Start here' })
  const changes = {
    title: 'Oceans',
    code: 'OCE-1',
    is_published: false,
    starts_at: '2030-01-10T08:00',
    ends_at: '2030-06-10T08:00',
    id_number: 'X-9',
    summary: 'All about **water**.',
    format: 'single' as const,
    layout: 'one' as const,
    activity_id: activity.id,
    show_grades: false,
    show_dates: false,
    show_completion_conditions: false,
    max_upload_mb: 5,
    completion_enabled: false,
    group_mode: 'visible' as const,
    group_mode_forced: true,
    default_grouping_id: grouping.id,
  }
  await t.as(teacher).courses.save(await settingsOf(s, teacher, changes))
  const form = await t.as(teacher).courses.form({ courseId })
  expect(form.values).toMatchObject(changes)
  expect(form).toMatchObject({ activities: [{ value: activity.id, label: 'Start here' }], groupings: [{ value: grouping.id, label: 'Labs' }], canDelete: false })
  expect(await s.log()).toEqual(['course.updated'])
  // Without a change there is nothing to log.
  await t.as(teacher).courses.save(await settingsOf(s, teacher))
  expect(await s.log()).toEqual(['course.updated'])
})

test('a teacher changes the settings but not the category', async () => {
  const { t, teacher, manager, courseId } = s
  const other = await t.make.category({ name: 'Elsewhere' })
  const form = await t.as(teacher).courses.form({ courseId })
  expect(form.place).toEqual(expect.any(String))
  await t.as(teacher).courses.save(await settingsOf(s, teacher, { category_id: other.id, title: 'Sea life' }))
  expect(await s.read()).toMatchObject({ title: 'Sea life', category_id: s.course.category_id })
  await t.as(manager).courses.save(await settingsOf(s, manager, { category_id: other.id, code: 'SEA-1' }))
  expect(await s.read()).toMatchObject({ code: 'SEA-1', category_id: other.id })
})

test('things of another course are refused', async () => {
  const { t, teacher } = s
  const activity = await t.make.page()
  const grouping = await t.make.grouping()
  const mine = await t.make.page({ course_id: s.courseId })
  await t.make.activity({ course_id: s.courseId, type: 'subsection' })
  await expect(t.as(teacher).courses.save(await settingsOf(s, teacher, { activity_id: activity.id, default_grouping_id: grouping.id }))).rejects.toMatchObject(
    wrong({ activity_id: expect.any(String), default_grouping_id: expect.any(String) }),
  )
  // A single activity course needs one as soon as there is one to choose, and a subsection is none.
  await expect(t.as(teacher).courses.save(await settingsOf(s, teacher, { format: 'single' }))).rejects.toMatchObject(wrong({ activity_id: expect.any(String) }))
  await t.db.updateTable('activities').set({ deleted_at: new Date() }).where('id', '=', mine.id).execute()
  await t.as(teacher).courses.save(await settingsOf(s, teacher, { format: 'single' }))
})

test('the activities that a single activity course can open are listed by title', async () => {
  const { t, teacher, courseId } = s
  for (const title of ['Waves', 'Coral', 'Tides']) await t.make.page({ course_id: courseId, title })
  expect((await t.as(teacher).courses.form({ courseId })).activities.map((activity) => activity.label)).toEqual(['Coral', 'Tides', 'Waves'])
})

test('a limit for uploads that is above the lowered one of the site does not stand in the way', async () => {
  await s.change({ max_upload_mb: 50 })
  await s.setting({ max_upload_mb: 10 })
  const values = await settingsOf(s, s.teacher)
  expect(values.max_upload_mb).toBeNull()
  await s.t.as(s.teacher).courses.save(values)
})

test('publishing tells the students who were waiting, once', async () => {
  const { t, teacher, student } = s
  await s.change({ is_published: false })
  const publish = async (is_published: boolean) => t.as(teacher).courses.save(await settingsOf(s, teacher, { is_published }))
  for (const on of [true, false, true]) await publish(on)
  await t.jobs.all()
  expect(await t.notices(student)).toEqual([expect.objectContaining({ title: 'You now have access to Marine Biology' })])
  expect(await t.notices(teacher)).toEqual([])
})

test('turning completion tracking on checks the students again', async () => {
  const { t, teacher, student, courseId } = s
  await s.change({ completion_enabled: false })
  const task = await t.make.page({ course_id: courseId, completion_rule: 'manual' })
  await t.make.activityCompletion({ activity_id: task.id, user_id: student.id })
  await t.as(teacher).courses.save(await settingsOf(s, teacher, { completion_enabled: true }))
  await t.jobs.all()
  expect((await s.enrolmentOf(student))?.completed_at).not.toBeNull()
})

test('joining with a key: a new one each time, and never in the log', async () => {
  const { t, teacher, courseId } = s
  const key = async () => {
    await t.as(teacher).courses.openJoining({ courseId })
    return (await t.as(teacher).courses.form({ courseId })).joining?.key as string
  }
  const [one, two] = [await key(), await key()]
  for (const made of [one, two]) expect(made).toMatch(/^[A-HJKMNP-Z2-9]{8}$/)
  expect(one).not.toBe(two)
  expect((await s.read()).enrolment_key).not.toContain(two)
  await t.as(teacher).courses.closeJoining({ courseId })
  expect(await s.read()).toMatchObject({ self_enrolment: false, enrolment_key: null })
  expect((await t.as(teacher).courses.form({ courseId })).joining).toBeNull()
  const events = await t.db.selectFrom('audit_events').selectAll().where('course_id', '=', courseId).execute()
  expect(events.length).toBeGreaterThanOrEqual(3)
  expect(JSON.stringify(events)).not.toMatch(new RegExp(`${one}|${two}`))
  expect(JSON.stringify(events)).toContain('enrolment_key')
})

test('the picture of a course: added, replaced, seen in the list and removed', async () => {
  const { t, teacher, student, outsider, courseId } = s
  const save = async (name: string, content: string | Buffer = png) =>
    t.as(teacher).courses.save(await settingsOf(s, teacher, { cover: await t.http(teacher).upload(name, content) }))
  const covers = () => t.db.selectFrom('files').select(['id', 'name']).where('attachable_type', '=', 'course').where('attachable_id', '=', courseId).execute()
  const cover = async (person: typeof student) => (await t.as(person).courses.list({ search: '', category: null, status: '', page: 1 })).courses[0]?.cover

  await save('wave.png')
  await save('shell.png')
  expect(await covers()).toEqual([expect.objectContaining({ name: 'shell.png' })])
  await s.change(withKey('OPENSEA1'))
  for (const person of [student, outsider, teacher]) {
    const url = await cover(person)
    expect(url).toEqual(expect.any(String))
    expect((await t.http(person).get(url as string)).statusCode).toBe(200)
  }

  await expect(save('notes.txt', 'Only text.')).rejects.toMatchObject(wrong({ cover: expect.any(String) }))
  await expect(save('drawing.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>')).rejects.toMatchObject(wrong({ cover: expect.any(String) }))
  await expect(save('photo.png', 'This is no picture.')).rejects.toMatchObject(wrong({ cover: expect.any(String) }))
  expect(await covers()).toHaveLength(1)

  await t.as(teacher).courses.removeCover({ courseId })
  expect([await covers(), await cover(student)]).toEqual([[], null])
})

test('a manager deletes a course, and nobody opens it any more', async () => {
  const { t, manager, teacher, student, courseId } = s
  await expect(t.as(teacher).courses.delete({ courseId })).rejects.toMatchObject(forbidden)
  expect((await t.as(manager).courses.form({ courseId })).canDelete).toBe(true)
  await t.as(manager).courses.delete({ courseId })
  for (const person of [teacher, student, manager]) await expect(t.as(person).courses.form({ courseId })).rejects.toMatchObject(notFound)
  expect(await s.log()).toEqual(['course.deleted'])
  // The people and their work are still there.
  expect((await s.enrolmentOf(student))?.ended_at).toBeNull()
})

test('somebody who stops teaching while the page is open changes nothing', async () => {
  const { t, teacher, courseId } = s
  const form = await settingsOf(s, teacher, { title: 'Mine' })
  await t.db.updateTable('enrolments').set({ role: 'student' }).where('user_id', '=', teacher.id).execute()
  const api = t.as(teacher).courses
  for (const call of [
    () => api.save(form),
    () => api.removeCover({ courseId }),
    () => api.openJoining({ courseId }),
    () => api.closeJoining({ courseId }),
    () => api.delete({ courseId }),
  ])
    await expect(call()).rejects.toMatchObject(forbidden)
  expect((await s.read()).title).toBe('Marine Biology')
})

test('a course in a hidden category stays a draft until the category is shown', async () => {
  const { t, manager } = s
  const hidden = await t.make.category({ visible: false })
  await t.as(manager).courses.save(await settingsOf(s, manager, { category_id: hidden.id }))
  expect(await s.read()).toMatchObject({ is_published: false, hidden_by_category: true })
  await t.as(manager).courses.save(await settingsOf(s, manager, { category_id: s.course.category_id }))
  expect(await s.read()).toMatchObject({ is_published: true, hidden_by_category: false })
})

test('the end that a site proposes is counted from the start of today', async () => {
  await s.setting({ course_default_end_after_days: 1 })
  const { values } = await s.t.as(s.manager).courses.newForm({ category: null })
  expect(new Date(`${values.ends_at}Z`).getTime() - new Date(`${values.starts_at}Z`).getTime()).toBe(day)
  expect(new Date(`${values.ends_at}Z`) < inDays(1)).toBe(true)
})
