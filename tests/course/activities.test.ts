import { beforeEach, expect, test, vi } from 'vitest'
import * as activities from '../../server/core/activities.ts'
import { changeSection } from '../../server/core/outline.ts'
import { settings } from '../../server/core/settings.ts'
import { type ActivityInput, activityInput } from '../../shared/course.ts'
import { makeScene, pageType, rules, type Scene, waitsFor } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const form = (values: object = {}): ActivityInput => activityInput.parse({ title: 'New thing', section_id: s.section.id, settings: { body: 'Text' }, ...values })
const create = (type: string, values: object = {}, user = s.teacher) => activities.createActivity(s.as(user), s.course.id, type, form(values))
const edit = async (activity: activities.Activity, values: object) => {
  const ctx = s.as(s.teacher)
  return activities.changeActivity(ctx, activity, form({ ...(await activities.activityForm(ctx, activity)), ...values }))
}
const wrong = (fields: Record<string, unknown>) => ({ code: 'BAD_REQUEST', cause: { fields: expect.objectContaining(fields) } })
const count = async () => (await s.db.selectFrom('activities').select('id').execute()).length

test('a teacher creates a page with times in their own time zone', async () => {
  const teacher = { ...s.teacher, timezone: 'Asia/Dhaka' }
  const activity = await create('page', { settings: { body: '# Hello' }, opens_at: '2027-01-10T09:00', due_at: '2027-01-12T09:00', completion_rule: 'viewed' }, teacher)
  expect(activity).toMatchObject({ type: 'page', section_id: s.section.id, course_id: s.course.id, title: 'New thing', opens_at: new Date('2027-01-10T03:00:00Z') })
  expect(await s.db.selectFrom('pages').select(['activity_id', 'body']).execute()).toEqual([{ activity_id: activity.id, body: '# Hello' }])
  expect(await s.audited('activity.created')).toEqual([{ title: 'New thing' }])
  expect(await activities.activityForm(s.as(teacher), activity)).toMatchObject({ opens_at: '2027-01-10T09:00', closes_at: null, settings: { body: '# Hello' } })
})

test('everything that is wrong is told at its field, and nothing is saved', async () => {
  const foreign = await s.make.grouping()
  const bad = create('page', { title: ' ', settings: { body: '' }, completion_rule: 'passed', grouping_id: foreign.id, section_id: (await s.make.section()).id })
  await expect(bad).rejects.toMatchObject(
    wrong({
      title: 'Enter a name.',
      'settings.body': 'Write some content.',
      completion_rule: expect.any(String),
      grouping_id: 'Choose a grouping.',
      section_id: 'Choose a section.',
    }),
  )
  expect(await count()).toBe(0)
  const { error } = activityInput.safeParse({ title: 'a'.repeat(201), section_id: 'x', opens_at: 'soon' })
  expect(new Set(error?.issues.map((issue) => issue.path[0]))).toEqual(new Set(['title', 'section_id', 'opens_at']))
})

test('two people add at the same moment and both find a place of their own', async () => {
  await Promise.all(Array.from({ length: 6 }, () => create('page')))
  const rows = await s.db.selectFrom('activities').select('position').orderBy('position').execute()
  expect(new Set(rows.map((row) => row.position)).size).toBe(6)
})

test('dates must be in order', async () => {
  const at = (opens_at: string | null, due_at: string | null, closes_at: string | null) => create('page', { opens_at, due_at, closes_at })
  await expect(at('2027-01-10T09:00', '2027-01-10T09:00', null)).rejects.toMatchObject(wrong({ due_at: expect.any(String) }))
  await expect(at('2027-01-10T09:00', '2027-01-11T09:00', '2027-01-11T08:59')).rejects.toMatchObject(wrong({ closes_at: expect.any(String) }))
  await expect(at('2027-01-10T09:00', null, '2027-01-10T09:00')).rejects.toMatchObject(wrong({ closes_at: expect.any(String) }))
  await at('2027-01-10T09:00', null, '2027-01-10T09:01')
  await at('2027-01-10T09:00', '2027-01-12T09:00', '2027-01-12T09:00')
})

test('only checked settings reach the type', async () => {
  const save = vi.spyOn(pageType, 'save')
  const activity = await create('page', { settings: { body: 'Text', activity_id: 999 } })
  expect(save).toHaveBeenCalledWith(expect.anything(), activity, { body: 'Text' })
  save.mockRestore()
})

test('a type that is unknown or turned off cannot be added, and what exists of it stays', async () => {
  await expect(create('nonsense')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const activity = await create('link')
  await settings.change(s.as(await s.make.administrator()), { disabled_activity_types: ['link'] })
  await expect(create('link')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(activities.newActivityForm(s.as(s.teacher), s.course, 'link', s.section.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect((await edit(activity, { title: 'Renamed' })).title).toBe('Renamed')
})

test('an activity of a type nobody knows has a stand-in, a key from an address has not', async () => {
  const gone = activities.activityTypeOf({ type: 'gone_exam' })
  expect(gone).toMatchObject({ key: 'gone_exam', missing: true, label: 'Unavailable activity' })
  expect(() => activities.activityType('gone_exam')).toThrow('Unknown activity type.')
})

test('editing changes the activity and can move it to another section', async () => {
  const activity = await s.make.page({ course_id: s.course.id, section_id: s.section.id, due_at: new Date('2027-01-12T09:00:00Z') }, { body: 'Old' })
  const second = await s.make.section({ course_id: s.course.id })
  const there = await s.activity({ section_id: second.id })
  const changed = await edit(activity, { title: 'New title', settings: { body: 'New' }, section_id: second.id })
  expect(changed).toMatchObject({ title: 'New title', due_at: new Date('2027-01-12T09:00:00Z') })
  expect(await s.db.selectFrom('pages').select('body').execute()).toEqual([{ body: 'New' }])
  expect(await s.ids(second.id)).toEqual([there.id, activity.id])
})

test('an activity cannot go to another course, a deleted section or, as a subsection, into a subsection', async () => {
  const activity = await create('page')
  const deleted = await s.make.section({ course_id: s.course.id, deleted_at: new Date() })
  for (const section of [await s.make.section(), deleted]) {
    await expect(edit(activity, { section_id: section.id })).rejects.toMatchObject(wrong({ section_id: 'Choose a section.' }))
  }
  const [outer, other] = [await create('subsection'), await create('subsection')]
  const inside = await s.insideOf(outer)
  expect((await edit(activity, { section_id: inside.id })).section_id).toBe(inside.id)
  await expect(edit(other, { section_id: inside.id })).rejects.toMatchObject(wrong({ section_id: 'Choose a section.' }))

  // The inside of a deleted subsection is no place either.
  await s.change('activities', outer.id, { deleted_at: new Date() })
  await expect(create('page', { section_id: inside.id })).rejects.toMatchObject(wrong({ section_id: 'Choose a section.' }))
})

test('the places for an activity follow the course page', async () => {
  const outer = await create('subsection', { title: 'Extra' })
  await s.make.section({ course_id: s.course.id, title: 'Week two' })
  const list = async (type: string) => (await activities.places(s.as(s.teacher), s.course.id, type)).map((place) => place.title || place.parent_title)
  expect(await list('page')).toEqual(['Week one', 'Extra', 'Week two'])
  expect(await list('subsection')).toEqual(['Week one', 'Week two'])
  expect((await s.insideOf(outer)).course_id).toBe(s.course.id)
})

test('a deleted activity cannot be saved any more', async () => {
  const activity = await create('page', { title: 'Original' })
  const ctx = s.as(s.teacher)
  const open = await activities.activityForm(ctx, activity)
  await s.change('activities', activity.id, { deleted_at: new Date() })
  await expect(activities.changeActivity(ctx, activity, { ...open, title: 'Changed' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(activities.findActivity(ctx, activity.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await s.audited('activity.updated')).toEqual([])
})

test('findActivity keeps to the course', async () => {
  const activity = await s.activity()
  expect((await activities.findActivity(s.as(s.teacher), activity.id, s.course.id)).id).toBe(activity.id)
  await expect(activities.findActivity(s.as(s.teacher), activity.id, (await s.make.course()).id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('text on the course page names itself', async () => {
  expect((await create('label', { title: '', intro: '## Read *this* [first](https://example.org)' })).title).toBe('Read this first')
  expect((await create('label', { title: '', intro: 'word '.repeat(20) })).title).toBe(`${'word '.repeat(10).trim()}...`)
  expect((await create('label', { title: '', intro: null })).title).toBe('Text on the course page')
  await expect(create('subsection', { title: '' })).rejects.toMatchObject(wrong({ title: 'Enter a name.' }))
})

test('restrictions are saved with the activity, and an activity cannot wait for itself', async () => {
  const first = await create('page', { completion_rule: 'manual' })
  const second = await create('page', { availability: rules([waitsFor(first.id)]) })
  expect(second.availability).toEqual(rules([waitsFor(first.id)]))
  expect((await activities.activityForm(s.as(s.teacher), second)).availability).toEqual(rules([waitsFor(first.id)]))
  expect((await s.check(second)).open).toBe(false)
  await expect(edit(second, { availability: rules([waitsFor(second.id)]) })).rejects.toMatchObject(wrong({ 'availability.conditions.0.activity_id': 'Choose an activity.' }))
  expect((await edit(second, { availability: rules([]) })).availability).toBeNull()
})

test('a new form starts with what the course prefers', async () => {
  const grouping = await s.make.grouping({ course_id: s.course.id })
  const course = await s.change('courses', s.course.id, { group_mode: 'visible', default_grouping_id: grouping.id })
  const ctx = s.as(s.teacher)
  const empty = await activities.newActivityForm(ctx, course, 'page', s.section.id)
  expect(empty).toMatchObject({ group_mode: 'visible', grouping_id: grouping.id, is_visible: true, completion_rule: 'none', settings: { body: '' } })
  expect(activityInput.safeParse({ ...empty, title: 'A' }).success).toBe(true)
  await expect(activities.newActivityForm(ctx, course, 'page', (await s.make.section()).id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('the type is told about a new title, and only then', async () => {
  const told: string[] = []
  const type = pageType as activities.ActivityType
  type.follow = async (_, activity, what) => {
    told.push(`${what} ${activity.title}`)
  }
  try {
    const activity = await create('page')
    await edit(activity, { settings: { body: 'More' } })
    await edit(activity, { title: 'Renamed' })
    expect(told).toEqual(['renamed Renamed'])
  } finally {
    type.follow = undefined
  }
})

test('General cannot be hidden, and a summary is kept', async () => {
  const general = await s.make.section({ course_id: s.course.id, position: 0, title: '' })
  expect((await changeSection(s.as(s.teacher), general, { summary: 'Welcome' })).summary).toBe('Welcome')
  await expect(changeSection(s.as(s.teacher), general, { is_visible: false })).rejects.toMatchObject({ code: 'FORBIDDEN' })
})
