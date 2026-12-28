import { beforeEach, expect, test } from 'vitest'
import type { Everybody, Outcome, Role } from '../kit/index.ts'
import { type Given, type Kit, makeKit, type Row } from '../kit/index.ts'

type Activity = Row<'activities'>
type Section = Row<'sections'>

let t: Kit
let people: Everybody
let course: Row<'courses'>
let general: Section
let one: Section
let two: Section
beforeEach(async () => {
  t = await makeKit()
  course = await t.make.course({ completion_enabled: true })
  general = await t.make.section({ course_id: course.id, position: 0, title: '' })
  one = await t.make.section({ course_id: course.id, position: 1, title: 'Week one' })
  two = await t.make.section({ course_id: course.id, position: 2, title: '' })
  people = await t.everybody(course)
})

const teacher = () => t.as(people.teacher).content
const add = (given: Given<'activities'> = {}) => t.make.activity({ type: 'link', course_id: course.id, section_id: one.id, ...given })
const again = (activity: Activity) => t.db.selectFrom('activities').selectAll().where('id', '=', activity.id).executeTakeFirstOrThrow()
const sectionAgain = (section: Section) => t.db.selectFrom('sections').selectAll().where('id', '=', section.id).executeTakeFirstOrThrow()
/** A subsection made by the program, with the section inside it. */
async function subsection(): Promise<[Activity, Section]> {
  await teacher().addSubsection({ sectionId: one.id })
  const activity = await t.db.selectFrom('activities').selectAll().where('type', '=', 'subsection').orderBy('id', 'desc').executeTakeFirstOrThrow()
  return [activity, await t.db.selectFrom('sections').selectAll().where('parent_activity_id', '=', activity.id).executeTakeFirstOrThrow()]
}
/** The page as a teacher sees it: the sections, each with its activities. */
const outline = async () => {
  const { sections } = await teacher().course({ courseId: course.id })
  return sections.map((section) => [
    section.title,
    ...section.activities.map((row) => (row.inside ? { [row.title]: row.inside.activities.map((inner) => inner.title) } : row.title)),
  ])
}
const audited = async () =>
  (await t.db.selectFrom('audit_events').select(['name', 'data']).where('name', 'like', 'activity.%').orderBy('id').execute()).map((row) => [row.name, row.data])

const staffOnly: Record<Role, Outcome> = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403, teacher: 'ok', manager: 'ok', administrator: 'ok' }

test('only whoever may change the course changes its outline', async () => {
  const [activity, link] = [await add(), await add()]
  const inCourse = { courseId: course.id }
  const inSection = { sectionId: one.id }
  const inActivity = { activityId: activity.id }
  const picked = { ...inCourse, kind: 'activity' as const, ids: [activity.id] }
  const gone = async (table: 'activities' | 'sections', id: number) => t.db.updateTable(table).set({ deleted_at: new Date() }).where('id', '=', id).execute()

  const calls: Record<string, (api: ReturnType<Kit['as']>['content']) => Promise<unknown>> = {
    tools: (api) => api.tools(inCourse),
    addSection: (api) => api.addSection({ ...inCourse, position: null }),
    changeSection: (api) => api.changeSection({ ...inSection, title: 'New name' }),
    sectionForm: (api) => api.sectionForm(inSection),
    saveSection: (api) => api.saveSection({ ...inSection, title: 'Week one', summary: null }),
    moveSection: (api) => api.moveSection({ ...inSection, step: 1 }),
    placeSection: (api) => api.placeSection({ ...inSection, position: 1 }),
    duplicateSection: (api) => api.duplicateSection(inSection),
    addSubsection: (api) => api.addSubsection(inSection),
    changeActivity: (api) => api.changeActivity({ ...inActivity, title: 'Other' }),
    moveActivity: (api) => api.moveActivity({ ...inActivity, step: 1 }),
    placeActivity: (api) => api.placeActivity({ ...inActivity, sectionId: one.id, position: 0 }),
    duplicateActivity: (api) => api.duplicateActivity(inActivity),
    showPicked: (api) => api.showPicked({ ...picked, is_visible: true }),
    duplicatePicked: (api) => api.duplicatePicked(picked),
    moveSections: (api) => api.moveSections({ ...inCourse, ids: [one.id], afterId: general.id }),
    moveActivities: (api) => api.moveActivities({ ...inCourse, ids: [activity.id], sectionId: one.id, afterId: null }),
    deleteActivity: async (api) => {
      await t.db.updateTable('activities').set({ deleted_at: null }).where('id', '=', link.id).execute()
      return api.deleteActivity({ activityId: link.id })
    },
    restoreActivity: async (api) => {
      await gone('activities', link.id)
      return api.restoreActivity({ activityId: link.id })
    },
    deletePicked: async (api) => {
      await t.db.updateTable('activities').set({ deleted_at: null }).where('id', '=', link.id).execute()
      return api.deletePicked({ ...picked, ids: [link.id] })
    },
    deleteSection: async (api) => {
      await t.db.updateTable('sections').set({ deleted_at: null }).where('id', '=', two.id).execute()
      return api.deleteSection({ sectionId: two.id })
    },
    restoreSection: async (api) => {
      await gone('sections', two.id)
      return api.restoreSection({ sectionId: two.id })
    },
  }
  for (const [name, call] of Object.entries(calls)) {
    await people
      // What is deleted is not there for whoever cannot bring it back.
      .expectRights((api) => call(api.content), name === 'restoreActivity' ? { ...staffOnly, student: 404, otherStudent: 404, assistant: 404 } : staffOnly)
      .catch((error) => {
        throw new Error(`${name}: ${error.message}`)
      })
  }
})

test('something of another course, or that is deleted, is not there', async () => {
  const other = await t.make.course()
  const away = await t.make.section({ course_id: other.id })
  const far = await t.make.activity({ course_id: other.id, section_id: away.id })
  const here = await add()
  const inCourse = { courseId: course.id }
  const notFound = { code: 'NOT_FOUND' }

  // The teacher has no part in the other course at all.
  await expect(teacher().changeSection({ sectionId: away.id, title: 'Mine' })).rejects.toMatchObject(notFound)
  await expect(teacher().changeActivity({ activityId: far.id, title: 'Mine' })).rejects.toMatchObject(notFound)
  // A manager may change both courses, and still nothing goes from one to the other.
  const manager = t.as(people.manager).content
  await expect(manager.placeActivity({ activityId: here.id, sectionId: away.id, position: 0 })).rejects.toMatchObject(notFound)
  await expect(manager.showPicked({ ...inCourse, kind: 'activity', ids: [here.id, far.id], is_visible: false })).rejects.toMatchObject(notFound)
  await expect(manager.showPicked({ ...inCourse, kind: 'section', ids: [away.id], is_visible: false })).rejects.toMatchObject(notFound)
  await expect(manager.moveActivities({ ...inCourse, ids: [far.id], sectionId: one.id, afterId: null })).rejects.toMatchObject(notFound)
  await expect(manager.moveActivities({ ...inCourse, ids: [here.id], sectionId: away.id, afterId: null })).rejects.toMatchObject(notFound)
  await expect(manager.moveSections({ ...inCourse, ids: [away.id], afterId: one.id })).rejects.toMatchObject(notFound)
  await expect(manager.moveSections({ ...inCourse, ids: [one.id], afterId: away.id })).rejects.toMatchObject(notFound)
  // All or nothing: the activity of this course was the first of the two.
  expect((await again(here)).is_visible).toBe(true)

  await teacher().deleteActivity({ activityId: here.id })
  await expect(teacher().changeActivity({ activityId: here.id, title: 'Back' })).rejects.toMatchObject(notFound)
  await expect(teacher().restoreActivity({ activityId: (await add()).id })).rejects.toMatchObject(notFound)
  await expect(teacher().restoreSection({ sectionId: one.id })).rejects.toMatchObject(notFound)
  await t.db.updateTable('courses').set({ deleted_at: new Date() }).where('id', '=', course.id).execute()
  await expect(teacher().addSection({ ...inCourse, position: null })).rejects.toMatchObject(notFound)
})

test('a teacher loses editing as soon as the role ends', async () => {
  await teacher().addSection({ courseId: course.id, position: null })
  await t.db
    .updateTable('enrolments')
    .set({ ends_at: new Date(Date.now() - 60_000) })
    .where('user_id', '=', people.teacher.id)
    .execute()
  await expect(teacher().addSection({ courseId: course.id, position: null })).rejects.toMatchObject({ code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/) })
})

// ---- Sections

test('a section is added, named, described, moved, hidden and highlighted', async () => {
  expect(await teacher().addSection({ courseId: course.id, position: null })).toEqual({ title: 'Section 3' })
  expect(await teacher().addSection({ courseId: course.id, position: 1 })).toEqual({ title: 'Section 1' })
  expect(await outline()).toEqual([['General'], ['Section 1'], ['Week one'], ['Section 3'], ['Section 4']])

  // Trimmed, and empty is the default name again.
  await teacher().changeSection({ sectionId: two.id, title: '  Reefs ' })
  expect((await sectionAgain(two)).title).toBe('Reefs')
  await teacher().changeSection({ sectionId: two.id, title: '   ' })
  expect((await sectionAgain(two)).title).toBe('')
  await expect(teacher().changeSection({ sectionId: two.id, title: 'x'.repeat(201) })).rejects.toMatchObject({ code: 'BAD_REQUEST' })

  await teacher().moveSection({ sectionId: two.id, step: -1 })
  expect((await sectionAgain(two)).position).toBe(2)
  await teacher().placeSection({ sectionId: two.id, position: 1 })
  expect((await sectionAgain(two)).position).toBe(1)

  await teacher().changeSection({ sectionId: one.id, is_highlighted: true })
  await teacher().changeSection({ sectionId: two.id, is_highlighted: true, is_visible: false })
  expect([(await sectionAgain(one)).is_highlighted, await sectionAgain(two)]).toMatchObject([false, { is_highlighted: true, is_visible: false }])
  await expect(teacher().changeSection({ sectionId: general.id, is_visible: false })).rejects.toMatchObject({ code: 'FORBIDDEN' })
})

test('the settings of a section: a name, a description and restrictions', async () => {
  await t.db.updateTable('users').set({ timezone: 'Asia/Dhaka' }).where('id', '=', people.teacher.id).execute()
  expect(await teacher().sectionForm({ sectionId: two.id })).toMatchObject({
    values: { title: '', summary: null },
    defaultTitle: 'Section 2',
    restrictions: { types: expect.any(Array) },
  })
  expect((await teacher().sectionForm({ sectionId: general.id })).restrictions).toBeNull()

  const availability = { must: true, match: 'all' as const, show: true, conditions: [{ type: 'date' as const, direction: 'from' as const, at: '2026-03-01T09:00', show: true }] }
  await teacher().saveSection({ sectionId: two.id, title: ' Reefs ', summary: '**Read** this', availability })
  expect(await sectionAgain(two)).toMatchObject({ title: 'Reefs', summary: '**Read** this', availability: { conditions: [{ at: '2026-03-01T03:00:00Z' }] } })
  // Typed and shown in the time of the teacher.
  expect((await teacher().sectionForm({ sectionId: two.id })).values.availability.conditions).toMatchObject([{ at: '2026-03-01T09:00' }])

  // An activity of another course is not one to wait for.
  const far = await t.make.activity()
  const waits = { ...availability, conditions: [{ type: 'completion' as const, activity_id: far.id, state: 'complete' as const, show: true }] }
  await expect(teacher().saveSection({ sectionId: two.id, title: '', summary: null, availability: waits })).rejects.toMatchObject({
    cause: { fields: { 'availability.conditions.0.activity_id': 'Choose an activity.' } },
  })
  // General is always open.
  await teacher().saveSection({ sectionId: general.id, title: 'Welcome', summary: '', availability })
  expect(await sectionAgain(general)).toMatchObject({ title: 'Welcome', summary: null, availability: null })
})

test('only an empty section can be deleted, and it can come back', async () => {
  const activity = await add()
  await expect(teacher().deleteSection({ sectionId: one.id })).rejects.toMatchObject({ code: 'CONFLICT', message: 'Move or delete the activities in this section first.' })
  await expect(teacher().deleteSection({ sectionId: general.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await teacher().deleteActivity({ activityId: activity.id })
  await teacher().deleteSection({ sectionId: one.id })
  expect(await outline()).toEqual([['General'], ['Section 1']])
  expect((await teacher().tools({ courseId: course.id })).deleted).toEqual([
    { kind: 'section', id: one.id, title: 'Week one', label: 'Section' },
    { kind: 'activity', id: activity.id, title: activity.title, label: 'URL' },
  ])
  await teacher().restoreSection({ sectionId: one.id })
  expect(await outline()).toEqual([['General'], ['Section 1'], ['Week one']])
})

test('a section is copied with everything in it, but not what no add-on knows', async () => {
  await add({ title: 'Tides' })
  await add({ title: 'Poll', type: 'poll_vote' })
  expect(await teacher().duplicateSection({ sectionId: one.id })).toEqual({ title: 'Week one' })
  expect(await outline()).toEqual([['General'], ['Week one', 'Tides', 'Poll'], ['Week one', 'Tides'], ['Section 3']])
  await expect(teacher().duplicateSection({ sectionId: general.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
})

// ---- Activities

test('an activity is renamed, hidden and indented, and each change is written down', async () => {
  const activity = await add({ title: 'Tides' })
  const change = (values: object) => teacher().changeActivity({ activityId: activity.id, ...values })
  await change({ title: ' High water ' })
  await change({ title: '  ' })
  expect((await again(activity)).title).toBe('High water')
  await change({ is_visible: false })
  for (let time = 0; time < 7; time++) await change({ indent: (await again(activity)).indent + 1 })
  expect(await again(activity)).toMatchObject({ is_visible: false, indent: 5 })
  await change({ indent: -1 })
  expect((await again(activity)).indent).toBe(0)
  expect(await audited()).toEqual(
    expect.arrayContaining([
      ['activity.updated', expect.objectContaining({ title: 'High water' })],
      ['activity.updated', expect.objectContaining({ is_visible: false })],
    ]),
  )
})

test('indent and group mode are refused where they do nothing', async () => {
  const [inner] = await subsection()
  await expect(teacher().changeActivity({ activityId: inner.id, indent: 1 })).rejects.toMatchObject({ cause: { fields: { indent: expect.any(String) } } })
  const link = await add()
  await expect(teacher().changeActivity({ activityId: link.id, group_mode: 'separate' })).rejects.toMatchObject({ cause: { fields: { group_mode: expect.any(String) } } })
  const forum = await t.make.forum({ course_id: course.id, section_id: one.id })
  // The course of these people forces its group mode.
  await expect(teacher().changeActivity({ activityId: forum.id, group_mode: 'visible' })).rejects.toThrow()
  await t.db.updateTable('courses').set({ group_mode_forced: false }).where('id', '=', course.id).execute()
  await teacher().changeActivity({ activityId: forum.id, group_mode: 'visible' })
  expect((await again(forum)).group_mode).toBe('visible')
})

test('activities go up, down, into another section and into a subsection', async () => {
  const [a, b] = [await add({ title: 'A' }), await add({ title: 'B' })]
  const [, inside] = await subsection()
  await teacher().moveActivity({ activityId: b.id, step: -1 })
  expect(await outline()).toEqual([['General'], ['Week one', 'B', 'A', { 'New subsection': [] }], ['Section 2']])
  await teacher().placeActivity({ activityId: a.id, sectionId: inside.id, position: 0 })
  await teacher().moveActivity({ activityId: b.id, step: -1 })
  expect(await outline()).toEqual([['General', 'B'], ['Week one', { 'New subsection': ['A'] }], ['Section 2']])

  const [second] = await subsection()
  await expect(teacher().placeActivity({ activityId: second.id, sectionId: inside.id, position: 0 })).rejects.toMatchObject({
    code: 'CONFLICT',
    message: 'A subsection cannot go inside another subsection.',
  })
  // The inside of a subsection is no section of its own.
  for (const call of [teacher().deleteSection, teacher().duplicateSection, teacher().addSubsection])
    await expect(call({ sectionId: inside.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('a copy has the content but not the work', async () => {
  const activity = await add({ title: 'Tides' })
  await t.make.activityCompletion({ activity_id: activity.id, user_id: people.student.id })
  expect(await teacher().duplicateActivity({ activityId: activity.id })).toEqual({ title: 'Tides' })
  expect(await outline()).toEqual([['General'], ['Week one', 'Tides', 'Tides'], ['Section 2']])
  expect(await t.db.selectFrom('activity_completions').selectAll().execute()).toHaveLength(1)
  const unknown = await add({ type: 'poll_vote', title: 'Poll' })
  await expect(teacher().duplicateActivity({ activityId: unknown.id })).rejects.toMatchObject({ cause: { fields: { type: expect.stringContaining('Poll cannot be copied') } } })
})

test('an activity that holds something is kept, and the answer says why', async () => {
  const plain = await add()
  const [outer, inside] = await subsection()
  await add({ section_id: inside.id })
  const unknown = await add({ type: 'poll_vote' })
  const task = await t.make.assignment({ course_id: course.id, section_id: one.id })
  await t.make.submission({ activity_id: task.id, user_id: people.student.id })

  const remove = async (activity: Activity) => (await teacher().deleteActivity({ activityId: activity.id })).kept
  expect([await remove(plain), await remove(outer), await remove(unknown), await remove(task)]).toEqual([null, 'inside', 'missing', 'work'])
  expect((await again(task)).deleted_at).toBeNull()
  expect(await audited()).toContainEqual(['activity.deleted', expect.objectContaining({ title: plain.title })])
  // Hiding is always possible.
  await teacher().changeActivity({ activityId: task.id, is_visible: false })
  expect((await again(task)).is_visible).toBe(false)

  await teacher().restoreActivity({ activityId: plain.id })
  expect(await again(plain)).toMatchObject({ deleted_at: null, section_id: one.id })
})

// ---- Many at once

test('many things are shown, hidden, copied and deleted at once', async () => {
  const [link, unknown] = [await add({ title: 'Tides' }), await add({ title: 'Poll', type: 'poll_vote' })]
  const activities = { courseId: course.id, kind: 'activity' as const, ids: [link.id, unknown.id, link.id] }
  await teacher().showPicked({ ...activities, is_visible: false })
  expect([(await again(link)).is_visible, (await again(unknown)).is_visible]).toEqual([false, false])
  expect(await teacher().duplicatePicked(activities)).toEqual({ left: 1 })
  expect(await outline()).toEqual([['General'], ['Week one', 'Tides', 'Tides', 'Poll'], ['Section 2']])
  expect(await teacher().deletePicked(activities)).toEqual({ kept: 1 })
  expect(await outline()).toEqual([['General'], ['Week one', 'Tides', 'Poll'], ['Section 2']])

  // General stays what and where it is.
  const sections = { courseId: course.id, kind: 'section' as const, ids: [general.id, one.id, two.id] }
  await teacher().showPicked({ ...sections, is_visible: false })
  expect([(await sectionAgain(general)).is_visible, (await sectionAgain(one)).is_visible]).toEqual([true, false])
  expect(await teacher().duplicatePicked(sections)).toEqual({ left: 0 })
  expect(await teacher().deletePicked(sections)).toEqual({ kept: 1 })
  expect((await outline()).map(([title]) => title)).toEqual(['General', 'Week one', 'Week one', 'Section 3'])
})

test('many things move at once and keep the order they were given in', async () => {
  const [a, b, c, d] = [await add({ title: 'A' }), await add({ title: 'B' }), await add({ title: 'C' }), await add({ title: 'D', section_id: two.id })]
  const [outer, inside] = await subsection()
  const move = (ids: number[], sectionId: number, afterId: number | null) => teacher().moveActivities({ courseId: course.id, ids, sectionId, afterId })
  await move([a.id, c.id], two.id, d.id)
  expect(await outline()).toEqual([['General'], ['Week one', 'B', { 'New subsection': [] }], ['Section 2', 'D', 'A', 'C']])
  await move([c.id, d.id], two.id, null)
  expect((await outline())[2]).toEqual(['Section 2', 'C', 'D', 'A'])
  await move([b.id], inside.id, null)
  expect((await outline())[1]).toEqual(['Week one', { 'New subsection': ['B'] }])

  // Nothing moves when one of them cannot.
  const [second] = await subsection()
  await expect(move([a.id, second.id], inside.id, null)).rejects.toMatchObject({ code: 'CONFLICT' })
  expect((await outline())[2]).toEqual(['Section 2', 'C', 'D', 'A'])
  expect((await again(outer)).section_id).toBe(one.id)

  await teacher().addSection({ courseId: course.id, position: null })
  await teacher().moveSections({
    courseId: course.id,
    ids: [one.id, two.id],
    afterId: (await t.db.selectFrom('sections').select('id').where('position', '=', 3).executeTakeFirstOrThrow()).id,
  })
  expect((await outline()).map(([title]) => title)).toEqual(['General', 'Section 1', 'Week one', 'Section 3'])
  await teacher().moveSections({ courseId: course.id, ids: [two.id], afterId: general.id })
  expect((await sectionAgain(two)).position).toBe(1)
})

test('two teachers who move at the same moment leave no gap and no double', async () => {
  const activities = [await add(), await add(), await add(), await add()]
  const manager = t.as(people.manager).content
  await Promise.all([
    ...activities.map((activity) => teacher().moveActivities({ courseId: course.id, ids: [activity.id], sectionId: two.id, afterId: null })),
    ...activities.map((activity) => manager.moveActivity({ activityId: activity.id, step: 1 })),
    manager.moveSections({ courseId: course.id, ids: [two.id], afterId: general.id }),
    teacher().addSection({ courseId: course.id, position: 1 }),
  ])
  const rows = await t.db.selectFrom('activities').select(['section_id', 'position']).where('course_id', '=', course.id).orderBy('section_id').orderBy('position').execute()
  expect(new Set(rows.map((row) => `${row.section_id} ${row.position}`)).size).toBe(4)
  const sections = await t.db.selectFrom('sections').select('position').where('course_id', '=', course.id).orderBy('position').execute()
  expect(sections.map((row) => row.position)).toEqual([0, 1, 2, 3])
})
