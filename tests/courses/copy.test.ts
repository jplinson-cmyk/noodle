import { beforeEach, expect, test } from 'vitest'
import { addManualItem, itemFor, saveCategory, updateItem } from '../../server/core/gradebook.ts'
import type { RestrictionSet } from '../../shared/course.ts'
import { type Given, questionKinds, type Row } from '../kit/index.ts'
import { makeScene, png, type Scene, settingsOf, withKey, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene(withKey('OPENSEA1'))
})
const rules = (...conditions: object[]) => ({ must: true, match: 'all', show: true, conditions }) as unknown as RestrictionSet
const start = async (changes: object = {}) => {
  const { t, manager, courseId } = s
  const { values } = await t.as(manager).courses.copyForm({ courseId })
  return t.as(manager).courses.copy({ courseId, ...values, ...changes })
}
/** Copies the course and gives the new one. */
const copied = async (changes: object = {}) => {
  await start({ code: 'NEW-1', ...changes })
  await s.t.jobs.all()
  const [copy] = await s.t.as(s.manager).courses.copies({ courseId: s.courseId })
  expect(copy).toMatchObject({ status: 'complete' })
  return s.read(copy?.course_id as number)
}
const activitiesOf = (course: { id: number }) => s.t.db.selectFrom('activities').selectAll().where('course_id', '=', course.id).orderBy('id').execute()
/** The ids of a table of this course, or of its copy. */
const one = async (type: string, course: { id: number }) => (await activitiesOf(course)).find((activity) => activity.type === type) as Row<'activities'>

test('a copy has the content, and nothing of the people or their work', async () => {
  const { t, manager, student, courseId } = s
  const read = await t.make.page({ course_id: courseId, title: 'Read', completion_rule: 'manual' }, { body: 'High **water**.' })
  const essay = await t.make.assignment({ course_id: courseId, title: 'Essay', availability: rules({ type: 'completion', show: true, activity_id: read.id, state: 'complete' }) })
  await s.change({
    completion_criteria: { match: 'all', activities: { match: 'all', ids: [read.id] } },
    format_options: JSON.stringify({ layout: 'one', activity_id: read.id }) as never,
  })
  await t.make.submission({ activity_id: essay.id, user_id: student.id })
  await t.make.grade({ grade_item_id: (await itemFor(t.ctx, essay)).id, user_id: student.id })
  await t.make.activityCompletion({ activity_id: read.id, user_id: student.id })
  await t.db
    .updateTable('activities')
    .set({ deleted_at: new Date() })
    .where('id', '=', (await t.make.page({ course_id: courseId, title: 'Thrown away' })).id)
    .execute()

  expect((await t.as(manager).courses.copyForm({ courseId })).values).toMatchObject({
    title: 'Marine Biology (copy)',
    code: 'BIO-101-copy',
    category_id: s.course.category_id,
    is_published: false,
  })
  await expect(start({ code: 'BIO-101' })).rejects.toMatchObject(wrong({ code: expect.any(String) }))
  await expect(start({ category_id: 999_999 })).rejects.toMatchObject(wrong({ category_id: expect.any(String) }))
  const copy = await copied({ title: 'The new one', starts_at: '2030-01-01T00:00', ends_at: '2030-06-01T00:00' })

  expect(copy).toMatchObject({
    title: 'The new one',
    code: 'NEW-1',
    is_published: false,
    self_enrolment: false,
    enrolment_key: null,
    starts_at: new Date('2030-01-01'),
    ends_at: new Date('2030-06-01'),
  })
  expect(await t.db.selectFrom('enrolments').select(['user_id', 'role']).where('course_id', '=', copy.id).execute()).toEqual([{ user_id: manager.id, role: 'teacher' }])
  const [newRead, newEssay, ...rest] = await activitiesOf(copy)
  expect([newRead?.title, newEssay?.title, rest]).toEqual(['Read', 'Essay', []])
  expect(
    (
      await t.db
        .selectFrom('pages')
        .select('body')
        .where('activity_id', '=', newRead?.id as number)
        .executeTakeFirstOrThrow()
    ).body,
  ).toBe('High **water**.')
  expect((newEssay?.availability as RestrictionSet | undefined)?.conditions[0]).toMatchObject({ activity_id: newRead?.id })
  expect(copy.completion_criteria).toEqual({ match: 'all', activities: { match: 'all', ids: [newRead?.id] } })
  expect(copy.format_options).toEqual({ layout: 'one', activity_id: newRead?.id })
  for (const table of ['submissions', 'grades', 'activity_completions'] as const) expect(await t.db.selectFrom(table).selectAll().execute()).toHaveLength(1)
  // The course page of the copy opens as any other.
  expect((await t.as(manager).content.course({ courseId: copy.id })).sections).toHaveLength(1)

  expect(await t.notices(manager)).toEqual([expect.objectContaining({ type: 'course.copied', title: 'The copy The new one is ready', url: `/courses/${copy.id}` })])
  expect(await s.log(copy.id)).toContain('course.copied')
  expect(await s.log()).toContain('course.copy_started')
})

test('the whole tree comes along: groups, gradebook, subsections, files and every kind of activity', async () => {
  const { t, courseId, teacher, student } = s
  const week = await t.make.section({ course_id: courseId, title: 'Week one', position: 1 })
  const red = await t.make.group({ course_id: courseId, name: 'Red' })
  const labs = await t.make.grouping({ course_id: courseId, name: 'Labs' })
  await t.make.groupingGroup({ grouping_id: labs.id, group_id: red.id })
  await t.make.groupMember({ group_id: red.id, user_id: student.id })
  await s.change({ default_grouping_id: labs.id, summary: `Start at /activities/${week.id} or /courses/${courseId}.` })

  const holder = await t.make.activity({ course_id: courseId, type: 'subsection', title: 'Extra', section_id: week.id })
  const inner = await t.db.selectFrom('sections').select('id').where('parent_activity_id', '=', holder.id).executeTakeFirstOrThrow()
  const deep = await t.make.page({ course_id: courseId, section_id: inner.id, title: 'Deep' }, { body: `Back to [the course](/courses/${courseId}).` })

  const outer = await saveCategory(t.ctx, courseId, { name: 'Outer' })
  const nested = await saveCategory(t.ctx, courseId, { name: 'Inner', parent_id: outer.id })
  const byHand = await addManualItem(t.ctx, courseId, { title: 'Attendance', category_id: nested.id, max_points: 20 })
  const essay = await t.make.assignment({
    course_id: courseId,
    section_id: week.id,
    grouping_id: labs.id,
    availability: rules({ type: 'grade', show: true, item: byHand.id, min: 50, max: null }, { type: 'group', show: true, group_id: red.id }),
  })
  await updateItem(t.ctx, await itemFor(t.ctx, essay), { category_id: outer.id, weight: 30 })

  const quiz = await t.make.quiz({ course_id: courseId, section_id: week.id })
  for (const kind of Object.keys(questionKinds) as (keyof typeof questionKinds)[]) await t.make.questionIn(quiz, kind)
  await t.make.quizAttempt({ activity_id: quiz.id, user_id: student.id })

  const lesson = await t.make.lesson({ course_id: courseId, section_id: week.id })
  const second = await t.make.lessonPage({ activity_id: lesson.id, position: 1 })
  await t.make.lessonPage({ activity_id: lesson.id, position: 0, answers: [{ id: 'a1', text: 'Jump', match: '', feedback: '', points: '0', jump: String(second.id) }] as never })
  const database = await t.make.database({ course_id: courseId, section_id: week.id })
  const field = await t.make.recordField({ activity_id: database.id })
  await t.db
    .updateTable('record_sets')
    .set({ sort_by: String(field.id) })
    .where('activity_id', '=', database.id)
    .execute()
  await t.make.record({ activity_id: database.id })
  const chapter = await t.make.bookChapter({ activity_id: (await t.make.book({ course_id: courseId, section_id: week.id })).id })
  await t.make.choiceAnswer({ choice_option_id: (await t.make.choiceOption({ activity_id: (await t.make.choice({ course_id: courseId, section_id: week.id })).id })).id })
  await t.make.feedbackItem({ activity_id: (await t.make.feedback({ course_id: courseId, section_id: week.id })).id })
  await t.make.discussion({ activity_id: (await t.make.forum({ course_id: courseId, section_id: week.id })).id })
  await t.make.workshopCriterion({ activity_id: (await t.make.workshop({ course_id: courseId, section_id: week.id })).id })
  for (const type of ['glossary', 'wiki', 'folder', 'link'] as const) await t.make[type]({ course_id: courseId, section_id: week.id })
  await t.make.calendarEvent({ type: 'course', course_id: courseId, user_id: teacher.id, title: 'Excursion' })
  await t.as(teacher).courses.save(await settingsOf(s, teacher, { cover: await t.http(teacher).upload('wave.png', png) }))

  const copy = await copied()
  const theirs = <Table extends 'groups' | 'groupings' | 'sections' | 'grade_categories' | 'calendar_events' | 'question_categories'>(
    table: Table,
    course: { id: number } = copy,
  ) =>
    t.db
      .selectFrom(table as 'groups')
      .selectAll()
      .where('course_id', '=', course.id)
      .orderBy('id')
      .execute() as unknown as Promise<Row<Table>[]>

  // Every table of the course has as many rows for the copy, except those of people.
  const [[newRed], [newLabs]] = [await theirs('groups'), await theirs('groupings')]
  expect([newRed?.name, newRed?.enrolment_key, newLabs?.name]).toEqual(['Red', null, 'Labs'])
  expect(
    await t.db
      .selectFrom('grouping_groups')
      .selectAll()
      .where('grouping_id', '=', newLabs?.id as number)
      .execute(),
  ).toEqual([expect.objectContaining({ grouping_id: newLabs?.id, group_id: newRed?.id })])
  expect(
    await t.db
      .selectFrom('group_members')
      .selectAll()
      .where('group_id', '=', newRed?.id as number)
      .execute(),
  ).toEqual([])
  expect(copy).toMatchObject({ default_grouping_id: newLabs?.id, summary: `Start at /activities/${week.id} or /courses/${copy.id}.` })

  const newInner = (await theirs('sections')).find((section) => section.parent_activity_id !== null)
  expect(newInner?.parent_activity_id).toBe((await one('subsection', copy)).id)
  const newDeep = (await activitiesOf(copy)).find((activity) => activity.title === 'Deep')
  expect([newDeep?.section_id, newDeep?.id === deep.id]).toEqual([newInner?.id, false])
  expect(
    (
      await t.db
        .selectFrom('pages')
        .select('body')
        .where('activity_id', '=', newDeep?.id as number)
        .executeTakeFirstOrThrow()
    ).body,
  ).toBe(`Back to [the course](/courses/${copy.id}).`)

  const categories = await theirs('grade_categories')
  const [newTotal, newOuter, newNested] = [null, 'Outer', 'Inner'].map((name) =>
    categories.find((category) => (name === null ? category.parent_id === null : category.name === name)),
  )
  expect([newOuter?.parent_id, newNested?.parent_id]).toEqual([newTotal?.id, newOuter?.id])
  const newEssay = await one('assignment', copy)
  const items = await t.db.selectFrom('grade_items').selectAll().where('course_id', '=', copy.id).execute()
  const newByHand = items.find((item) => item.title === 'Attendance')
  expect(newByHand).toMatchObject({ category_id: newNested?.id, max_points: 20 })
  expect(items.find((item) => item.activity_id === newEssay.id)).toMatchObject({ category_id: newOuter?.id, weight: 30 })
  expect(newEssay.grouping_id).toBe(newLabs?.id)
  expect((newEssay.availability as RestrictionSet).conditions).toEqual([expect.objectContaining({ item: newByHand?.id }), expect.objectContaining({ group_id: newRed?.id })])

  const newQuiz = await one('quiz', copy)
  const slots = await t.db
    .selectFrom('quiz_slots')
    .innerJoin('questions', 'questions.id', 'quiz_slots.question_id')
    .innerJoin('question_categories', 'question_categories.id', 'questions.category_id')
    .select(['question_categories.course_id', 'questions.type'])
    .where('activity_id', '=', newQuiz.id)
    .orderBy('quiz_slots.position')
    .execute()
  expect(slots.map((slot) => slot.type)).toEqual(Object.keys(questionKinds))
  expect(new Set(slots.map((slot) => slot.course_id))).toEqual(new Set([copy.id]))
  expect(await t.db.selectFrom('quiz_attempts').select('id').where('activity_id', '=', newQuiz.id).execute()).toEqual([])

  const pages = await t.db
    .selectFrom('lesson_pages')
    .selectAll()
    .where('activity_id', '=', (await one('lesson', copy)).id)
    .orderBy('position')
    .execute()
  expect((pages[0]?.answers as { jump: string }[] | undefined)?.[0]?.jump).toBe(String(pages[1]?.id))
  const newDatabase = await one('database', copy)
  const [newField] = await t.db.selectFrom('record_fields').select('id').where('activity_id', '=', newDatabase.id).execute()
  expect((await t.db.selectFrom('record_sets').select('sort_by').where('activity_id', '=', newDatabase.id).executeTakeFirstOrThrow()).sort_by).toBe(String(newField?.id))
  expect(await t.db.selectFrom('records').select('id').where('activity_id', '=', newDatabase.id).execute()).toEqual([])
  expect(
    (
      await t.db
        .selectFrom('book_chapters')
        .select('title')
        .where('activity_id', '=', (await one('book', copy)).id)
        .execute()
    ).map((row) => row.title),
  ).toEqual([chapter.title])
  expect(
    await t.db
      .selectFrom('discussions')
      .select('id')
      .where('activity_id', '=', (await one('forum', copy)).id)
      .execute(),
  ).toEqual([])
  expect((await theirs('calendar_events')).map((event) => event.title)).toEqual(['Excursion'])

  const covers = await t.db.selectFrom('files').selectAll().where('attachable_type', '=', 'course').orderBy('id').execute()
  expect(covers.map((file) => file.attachable_id)).toEqual([courseId, copy.id])
  expect(covers[0]?.path).not.toBe(covers[1]?.path)

  // Nothing of the copy leads back to the original, and the original is as it was.
  const kinds = (rows: Row<'activities'>[]) => rows.map((activity) => activity.type).sort()
  expect(kinds(await activitiesOf(copy))).toEqual(kinds(await activitiesOf(s.course)))
  for (const activity of await activitiesOf(copy)) {
    if (activity.type !== 'subsection') await t.as(s.manager).content.activity({ activityId: activity.id })
  }
})

test('an activity whose add-on is not here stays behind, and the list names it', async () => {
  const { t, manager, courseId } = s
  await t.make.activity({ course_id: courseId, type: 'hologram', title: 'Whale in 3D' })
  await t.make.page({ course_id: courseId, title: 'Read' })
  const copy = await copied()
  expect((await activitiesOf(copy)).map((activity) => activity.title)).toEqual(['Read'])
  expect(await t.as(manager).courses.copies({ courseId })).toEqual([expect.objectContaining({ leftOut: ['Whale in 3D'], hidden: [], by: 'Mia Manager', course_id: copy.id })])
})

test('a copy into a hidden category stays a draft', async () => {
  const hidden = await s.t.make.category({ visible: false })
  expect(await copied({ is_published: true, category_id: hidden.id })).toMatchObject({ is_published: false, hidden_by_category: true })
})

test('nothing is copied when the right was lost while it waited', async () => {
  const { t, manager, courseId } = s
  await start()
  await t.db.updateTable('users').set({ site_role: 'member' }).where('id', '=', manager.id).execute()
  await expect(t.jobs.all()).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect((await t.db.selectFrom('course_copies').selectAll().executeTakeFirstOrThrow()).status).toBe('failed')
  expect(await t.db.selectFrom('courses').select('id').execute()).toEqual([{ id: courseId }])
  expect(await t.notices(manager)).toEqual([])
})

test('when the short name was taken meanwhile, the copy fails and leaves nothing behind', async () => {
  const { t, manager, courseId } = s
  await t.make.page({ course_id: courseId } satisfies Given<'activities'>)
  const { id } = await start({ code: 'NEW-1' })
  expect(await t.as(manager).courses.copies({ courseId })).toEqual([expect.objectContaining({ id, status: 'queued', title: 'Marine Biology (copy)', course_id: null })])
  await t.make.course({ code: 'NEW-1' })
  await expect(t.jobs.all()).rejects.toThrow('Another course uses this short name')
  expect(await t.as(manager).courses.copies({ courseId })).toEqual([expect.objectContaining({ id, status: 'failed', course_id: null })])
  expect(await t.db.selectFrom('activities').select('id').execute()).toHaveLength(1)
})
