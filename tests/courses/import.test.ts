import { beforeEach, expect, test } from 'vitest'
import { check } from '../../server/core/availability.ts'
import { addManualItem, itemFor, record, saveCategory, updateItem } from '../../server/core/gradebook.ts'
import type { RestrictionSet } from '../../shared/course.ts'
import type { Given, Row } from '../kit/index.ts'
import { inDays, makeScene, notFound, runImport, type Scene, wrong } from './scene.ts'

/** From the course of the scene into another one of the same teacher. */
let s: Scene
let target: Row<'courses'>
let week: Row<'sections'>
let general: Row<'sections'>
beforeEach(async () => {
  s = await makeScene()
  const { t, courseId, teacher } = s
  general = await t.make.section({ course_id: courseId, position: 0, title: '' })
  week = await t.make.section({ course_id: courseId, position: 1, title: 'Week one' })
  target = await t.make.course({ title: 'Oceans', code: 'OCE-1' })
  await t.make.section({ course_id: target.id, position: 0, title: 'General' })
  await t.make.section({ course_id: target.id, position: 1, title: 'Section 1' })
  await t.make.enrolment({ course_id: target.id, user_id: teacher.id, role: 'teacher' })
})
const into = (changes: Parameters<typeof runImport>[4] = {}) => runImport(s.t, s.teacher, s.course, target, changes)
const link = (given: Given<'activities'> = {}) => s.t.make.link({ course_id: s.courseId, section_id: week.id, ...given })
const rules = (must: boolean, ...conditions: object[]) => ({ must, match: 'all', show: true, conditions }) as unknown as RestrictionSet
const sections = () => s.t.db.selectFrom('sections').selectAll().where('course_id', '=', target.id).where('parent_activity_id', 'is', null).orderBy('position').execute()
const activities = () => s.t.db.selectFrom('activities').selectAll().where('course_id', '=', target.id).orderBy('id').execute()
const condition = (activity: Row<'activities'> | undefined) => (activity?.availability as RestrictionSet | undefined)?.conditions[0]

test('everything is added to the end, and nothing is replaced', async () => {
  const { t, courseId, student, teacher } = s
  await t.make.page({ course_id: courseId, section_id: general.id, title: 'Welcome' })
  const read = await link({ title: 'Read', completion_rule: 'manual' })
  const essay = await t.make.assignment({
    course_id: courseId,
    section_id: week.id,
    title: 'Essay',
    due_at: new Date('2030-05-01T10:00Z'),
    availability: rules(true, { type: 'completion', show: true, activity_id: read.id, state: 'complete' }),
  })
  const category = await saveCategory(t.ctx, courseId, { name: 'Work' })
  const scale = await t.make.scale({ course_id: courseId, name: 'Words', words: ['Poor', 'Good'] })
  const item = await itemFor(t.ctx, essay)
  await updateItem(t.ctx, item, { category_id: category.id, type: 'scale', scale_id: scale.id, weight: 30 })
  await record(t.ctx, await itemFor(t.ctx, essay), student.id, 2)

  expect(await t.as(teacher).courses.importSource({ courseId: target.id, sourceId: courseId })).toMatchObject({
    code: 'BIO-101',
    sections: [
      { value: general.id, activities: [{ label: 'Welcome' }] },
      { value: week.id, label: 'Week one', activities: [{ label: 'Read' }, { label: 'Essay' }] },
    ],
  })
  expect(await into()).toEqual({ status: 'complete', result: { sections: 1, activities: 3, skipped: [] } })

  expect((await sections()).map((section) => section.title)).toEqual(['General', 'Section 1', 'Week one'])
  const [welcome, newRead, newEssay] = await activities()
  const [first, , last] = await sections()
  expect([welcome?.section_id, newRead?.section_id, newEssay?.section_id]).toEqual([first?.id, last?.id, last?.id])
  expect(
    (
      await t.db
        .selectFrom('links')
        .select('url')
        .where('activity_id', '=', newRead?.id as number)
        .executeTakeFirstOrThrow()
    ).url,
  ).toBe('https://example.com/reading')
  expect(newEssay?.due_at).toEqual(new Date('2030-05-01T10:00Z'))
  expect(condition(newEssay)).toMatchObject({ activity_id: newRead?.id })

  const column = await itemFor(t.ctx, newEssay as Row<'activities'>)
  expect(column).toMatchObject({ category_id: null, weight: 30, type: 'scale' })
  expect((await t.db.selectFrom('scales').select('course_id').where('id', '=', column.scale_id).executeTakeFirstOrThrow()).course_id).toBe(target.id)
  expect(await t.db.selectFrom('grades').select('id').where('grade_item_id', '=', column.id).execute()).toEqual([])
  // The original is as it was.
  expect(await itemFor(t.ctx, essay)).toMatchObject({ category_id: category.id, scale_id: scale.id })
  expect(await s.log(target.id)).toContain('course.imported')
})

test('only what was chosen comes along, and a condition that got lost keeps people out', async () => {
  const { t, student } = s
  const read = await link({ title: 'Read', completion_rule: 'manual' })
  const then = await link({ title: 'Then this', availability: rules(false, { type: 'completion', show: true, activity_id: read.id, state: 'complete' }) })
  await t.db.updateTable('sections').set({ is_visible: false }).where('id', '=', week.id).execute()
  await t.make.enrolment({ course_id: target.id, user_id: student.id })
  await expect(into({ sectionIds: [999_999] })).rejects.toMatchObject(wrong({ sectionIds: 'Choose at least one section.' }))
  await into({ names: false, visibility: false, sectionIds: [week.id], activityIds: [then.id] })

  const last = (await sections()).at(-1)
  expect(last).toMatchObject({ title: '', summary: null, is_visible: true, position: 2 })
  const [copy, ...rest] = await activities()
  expect([copy?.title, rest]).toEqual(['Then this', []])
  expect((await check(t.ctx, copy as Row<'activities'>, student.id)).open).toBe(false)

  await into({ activities: false, sectionIds: [week.id] })
  expect((await sections()).at(-1)).toMatchObject({ title: 'Week one', is_visible: false, position: 3 })
  expect(await activities()).toHaveLength(1)
})

test('groups are found by their name, and made only when asked', async () => {
  const { t, courseId } = s
  const red = await t.make.group({ course_id: courseId, name: 'Red', enrolment_key: 'secret' })
  const labs = await t.make.grouping({ course_id: courseId, name: 'Labs' })
  await t.make.groupingGroup({ grouping_id: labs.id, group_id: red.id })
  await link({ grouping_id: labs.id, group_mode: 'separate', availability: rules(true, { type: 'group', show: true, group_id: red.id }) })
  const groups = () => t.db.selectFrom('groups').selectAll().where('course_id', '=', target.id).execute()

  await into()
  expect(await groups()).toEqual([])
  expect((await activities()).at(-1)).toMatchObject({ grouping_id: null, group_mode: 'separate' })
  await into({ groups: true })
  await into({ groups: true })
  const [made, ...rest] = await groups()
  expect([made?.name, made?.enrolment_key, rest]).toEqual(['Red', null, []])
  const [grouping] = await t.db.selectFrom('groupings').selectAll().where('course_id', '=', target.id).execute()
  expect(
    await t.db
      .selectFrom('grouping_groups')
      .selectAll()
      .where('grouping_id', '=', grouping?.id as number)
      .execute(),
  ).toHaveLength(1)
  const last = (await activities()).at(-1)
  expect(last?.grouping_id).toBe(grouping?.id)
  expect(condition(last)).toMatchObject({ group_id: made?.id })
})

test('grade categories and items added by hand come along when asked, and never twice', async () => {
  const { t, courseId } = s
  const outer = await saveCategory(t.ctx, courseId, { name: 'Outer', aggregation: 'mean' })
  const inner = await saveCategory(t.ctx, courseId, { name: 'Inner', parent_id: outer.id })
  const byHand = await addManualItem(t.ctx, courseId, { title: 'Attendance', category_id: inner.id, max_points: 20 })
  const essay = await t.make.assignment({ course_id: courseId, section_id: week.id, availability: rules(true, { type: 'grade', show: true, item: byHand.id, min: 50, max: null }) })
  await updateItem(t.ctx, await itemFor(t.ctx, essay), { category_id: outer.id })
  for (let time = 0; time < 2; time++) await into({ gradebook: true })

  const categories = await t.db.selectFrom('grade_categories').selectAll().where('course_id', '=', target.id).where('parent_id', 'is not', null).execute()
  expect(categories.map((category) => category.name).sort()).toEqual(['Inner', 'Outer'])
  const [newOuter, newInner] = ['Outer', 'Inner'].map((name) => categories.find((category) => category.name === name))
  expect(newOuter?.aggregation).toBe('mean')
  expect(newInner?.parent_id).toBe(newOuter?.id)
  const items = await t.db.selectFrom('grade_items').selectAll().where('course_id', '=', target.id).where('activity_id', 'is', null).execute()
  expect(items).toEqual([expect.objectContaining({ title: 'Attendance', max_points: 20, category_id: newInner?.id })])
  const [copy] = await activities()
  expect((await itemFor(t.ctx, copy as Row<'activities'>)).category_id).toBe(newOuter?.id)
  expect(condition(copy)).toMatchObject({ item: items[0]?.id })
  expect((await itemFor(t.ctx, essay)).category_id).toBe(outer.id)
  expect((await t.db.selectFrom('grade_items').select('category_id').where('id', '=', byHand.id).executeTakeFirstOrThrow()).category_id).toBe(inner.id)
})

test('a course without a general section gets one', async () => {
  const { t, courseId } = s
  await t.db.deleteFrom('sections').where('course_id', '=', target.id).execute()
  await t.make.page({ course_id: courseId, section_id: general.id, title: 'Welcome' })
  await link({ title: 'Read' })
  expect((await into()).result).toEqual({ sections: 1, activities: 2, skipped: [] })
  expect((await sections()).map((section) => [section.position, section.title])).toEqual([
    [0, ''],
    [1, 'Week one'],
  ])
})

test('a subsection comes with what is in it, and a missing add-on is named', async () => {
  const { t, courseId } = s
  const holder = await t.make.activity({ course_id: courseId, section_id: week.id, type: 'subsection', title: 'Extra' })
  const inner = await t.db.selectFrom('sections').select('id').where('parent_activity_id', '=', holder.id).executeTakeFirstOrThrow()
  await t.make.page({ course_id: courseId, section_id: inner.id, title: 'Deep' })
  await t.make.activity({ course_id: courseId, section_id: inner.id, type: 'hologram', title: 'Whale in 3D' })
  await t.make.activity({ course_id: courseId, section_id: week.id, type: 'hologram', title: 'Shark in 3D' })
  const { result } = await into()
  expect(result?.skipped.toSorted()).toEqual(['Shark in 3D', 'Whale in 3D'])
  const copy = (await activities()).find((activity) => activity.type === 'subsection')
  const newInner = await t.db
    .selectFrom('sections')
    .select('id')
    .where('parent_activity_id', '=', copy?.id as number)
    .executeTakeFirstOrThrow()
  expect((await activities()).filter((activity) => activity.section_id === newInner.id).map((activity) => activity.title)).toEqual(['Deep'])
})

test('a quiz comes with its questions and is as open as before, without the attempts', async () => {
  const { t, courseId, student } = s
  const quiz = await t.make.quiz({ course_id: courseId, section_id: week.id, title: 'Check' })
  await t.make.questionIn(quiz)
  await t.make.quizAttempt({ activity_id: quiz.id, user_id: student.id })
  await into()
  const [copy] = await activities()
  expect(copy?.is_visible).toBe(true)
  const slots = await t.db
    .selectFrom('quiz_slots')
    .innerJoin('questions', 'questions.id', 'question_id')
    .innerJoin('question_categories', 'question_categories.id', 'category_id')
    .select('question_categories.course_id')
    .where('activity_id', '=', copy?.id as number)
    .execute()
  expect(slots).toEqual([{ course_id: target.id }])
  expect(
    await t.db
      .selectFrom('quiz_attempts')
      .select('id')
      .where('activity_id', '=', copy?.id as number)
      .execute(),
  ).toEqual([])
})

test('it runs in the background and asks for the right again', async () => {
  const { t, teacher, courseId } = s
  await link()
  const api = t.as(teacher).courses
  const everything = { activities: true, names: true, visibility: true, groups: false, gradebook: false, sectionIds: [week.id], activityIds: [] }
  const { id } = await api.import({ courseId: target.id, sourceId: courseId, ...everything })
  const read = () => api.importResult({ courseId: target.id, importId: id })
  expect(await read()).toEqual({ status: 'queued', result: null })
  await t.db.updateTable('enrolments').set({ ended_at: new Date() }).where('course_id', '=', courseId).where('user_id', '=', teacher.id).execute()
  await expect(t.jobs.all()).rejects.toMatchObject(notFound)
  expect(await read()).toEqual({ status: 'failed', result: null })
  expect(await sections()).toHaveLength(2)

  // Only who asked reads how it went, and only in the course it went to.
  const other = await t.make.teacher(target)
  await expect(t.as(other).courses.importResult({ courseId: target.id, importId: id })).rejects.toMatchObject(notFound)
  // An import is no copy of the course.
  expect(await t.as(s.manager).courses.copies({ courseId })).toEqual([])
})

test('people import only between courses they teach', async () => {
  const { t, teacher, manager, courseId } = s
  const foreign = await t.make.course({ title: 'Not mine at all' })
  const left = await t.make.course({ title: 'Left long ago' })
  await t.make.enrolment({ course_id: left.id, user_id: teacher.id, role: 'teacher', ended_at: inDays(-1) })
  const helped = await t.make.course({ title: 'Only an assistant' })
  await t.make.enrolment({ course_id: helped.id, user_id: teacher.id, role: 'assistant' })
  const sources = async (person: Row<'users'>, search = '') => (await t.as(person).courses.importSources({ courseId: target.id, search })).courses.map((course) => course.title)
  expect(await sources(teacher)).toEqual(['Marine Biology'])
  expect(await sources(teacher, 'bio-1')).toEqual(['Marine Biology'])
  expect(await sources(teacher, '%')).toEqual([])
  expect(await sources(manager)).toEqual(['Left long ago', 'Marine Biology', 'Not mine at all', 'Only an assistant'])

  const api = t.as(teacher).courses
  for (const { id } of [foreign, left, target]) await expect(api.importSource({ courseId: target.id, sourceId: id })).rejects.toMatchObject(notFound)
  await expect(api.importSource({ courseId: target.id, sourceId: helped.id })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(
    api.import({ courseId: target.id, sourceId: foreign.id, activities: true, names: true, visibility: true, groups: false, gradebook: false, sectionIds: [1], activityIds: [] }),
  ).rejects.toMatchObject(notFound)
  await t.as(manager).courses.importSource({ courseId, sourceId: foreign.id })
})
