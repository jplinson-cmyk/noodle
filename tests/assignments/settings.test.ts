import { beforeEach, describe, expect, test } from 'vitest'
import { activityForm, changeActivity, createActivity, newActivityForm } from '../../server/core/activities.ts'
import { record } from '../../server/core/gradebook.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { ownData } from '../../server/modules/assignments/own-data.ts'
import { assignmentType } from '../../server/modules/assignments/type.ts'
import type { AssignmentSettings } from '../../shared/assignments.ts'
import { assignmentDefaults, span, timeRemaining, wordsIn } from '../../shared/assignments.ts'
import { type Class, day, from, makeClass, refused, typed, wrong } from './class.ts'

let c: Class
beforeEach(async () => {
  c = await makeClass()
})
const reload = (id = c.activityId) => c.db.selectFrom('activities').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
const load = async (id?: number) => (await activityForm(await c.t.ctxOf(c.teacher), await reload(id))).settings as AssignmentSettings
/** What the form of an activity does when the teacher saves it. */
async function edit(settings: Partial<AssignmentSettings>, more: object = {}) {
  const ctx = await c.t.ctxOf(c.teacher)
  const activity = await reload()
  const form = await activityForm(ctx, activity)
  return changeActivity(ctx, activity, { ...form, ...more, settings: { ...form.settings, ...settings } })
}
async function add(settings: Partial<AssignmentSettings> = {}) {
  const ctx = await c.t.ctxOf(c.teacher)
  const form = await newActivityForm(ctx, c.course, 'assignment', c.activity.section_id)
  return createActivity(ctx, c.course.id, 'assignment', { ...form, title: 'Lab report', settings: { ...form.settings, ...settings } })
}
const itemOf = (id: number) => c.db.selectFrom('grade_items').selectAll().where('activity_id', '=', id).executeTakeFirstOrThrow()
/** The messages of a service that was called without the API around it. */
const messages = async (work: Promise<unknown>) => {
  const error = (await work.then(
    () => null,
    (error: unknown) => error,
  )) as { cause?: { fields?: Record<string, string> } } | null
  return error?.cause?.fields
}

describe('settings', () => {
  test('start with values that are right, and marks start hidden', async () => {
    const activity = await add()
    expect(await load(activity.id)).toEqual(assignmentDefaults)
    expect(await itemOf(activity.id)).toMatchObject({ is_visible: false, max_points: 100, type: 'value' })
  })

  test('go in and come out', async () => {
    const { teacher, t, make, course } = c
    const scale = await make.scale({ course_id: course.id, words: ['No', 'Yes'] })
    const given = { accepts_text: true, word_limit: 500, file_types: 'PDF, .docx', team_submission: true, team_all_submit: true, remind_at: typed(from(9 * day)) }
    const activity = await add({ ...given, grade_type: 'scale', scale_id: scale.id, extra_files: [await c.upload(teacher, 'brief.txt')] })
    expect(await load(activity.id)).toMatchObject({ ...given, file_types: 'pdf, docx', grade_type: 'scale', scale_id: scale.id, max_points: 2 })

    const form = await t.as(teacher).assignments.settingsForm({ courseId: course.id, activityId: activity.id })
    expect(form).toMatchObject({ files: [{ name: 'brief.txt' }], scales: expect.arrayContaining([{ id: scale.id, name: scale.name }]), isUsed: false })
    // Only a file of this activity goes.
    const fileId = form.files[0]?.id ?? 0
    await edit({ remove_files: [fileId] })
    expect(await c.db.selectFrom('files').select('id').where('id', '=', fileId).execute()).toHaveLength(1)
  })

  test('that cannot be right are refused', async () => {
    const bad: [Partial<AssignmentSettings>, string][] = [
      [{ grade_type: 'video' as 'value' }, 'grade_type'],
      [{ grade_type: 'scale', scale_id: null }, 'scale_id'],
      [{ grade_type: 'scale', scale_id: 999 }, 'scale_id'],
      [{ max_files: 21 }, 'max_files'],
      [{ max_files: 0 }, 'max_files'],
      [{ file_types: 'pdf; rm -rf /' }, 'file_types'],
      [{ max_points: 0 }, 'max_points'],
      [{ max_points: 10.125 }, 'max_points'],
      [{ max_points: 10, pass_points: 11 }, 'pass_points'],
      [{ max_attempts: 31 }, 'max_attempts'],
    ]
    for (const [settings, field] of bad) expect(await messages(edit(settings))).toHaveProperty([`settings.${field}`])
  })

  test('that would hurt marks or show names stay as they are', async () => {
    const { ada, teacher, t } = c
    await record(await t.ctxOf(teacher), await c.item(), ada.id, 80, { markerId: teacher.id })
    expect(await messages(edit({ max_points: 70 }))).toHaveProperty(['settings.max_points'])
    // The workflow would open the item, and with it the hidden mark.
    for (const change of [{ workflow: true }, { team_submission: true }, { blind: true }]) {
      expect(await messages(edit(change))).toEqual({ [`settings.${Object.keys(change)[0]}`]: 'There is work or a grade already, so this cannot change any more.' })
    }
    expect((await itemOf(c.activityId)).is_visible).toBe(false)
    expect((await t.as(teacher).assignments.settingsForm({ courseId: c.course.id, activityId: c.activityId })).isUsed).toBe(true)
  })

  test('belong together', async () => {
    await edit({ workflow: true, allocation: true })
    expect((await itemOf(c.activityId)).is_visible).toBe(true)
    await edit({ workflow: false, allocation: true, team_all_submit: true, grade_type: 'none', grading_method: 'rubric' })
    expect(await load()).toMatchObject({ allocation: false, team_all_submit: false, grading_method: 'simple', grade_type: 'none' })
  })

  test('count work that was sent before the completion rule', async () => {
    await c.sent(c.ada)
    await edit({}, { completion_rule: 'submitted' })
    expect(await c.done()).toEqual([c.ada.id])
  })
})

test('a copy has the settings, files and rubric, and no work', async () => {
  const { ada, teacher, make, activityId, t, db } = c
  await c.setAssignment({ word_limit: 200, grading_method: 'rubric' })
  const form = await make.gradingForm({ activity_id: activityId, options: { preview: false } })
  const criterion = await make.gradingCriterion({ grading_form_id: form.id, title: 'Argument' })
  await make.gradingLevel({ grading_criterion_id: criterion.id, points: 0 })
  await make.gradingLevel({ grading_criterion_id: criterion.id, points: 4 })
  await make.file({ attachable_type: 'activity', attachable_id: activityId, collection: 'content', name: 'brief.txt', uploaded_by: teacher.id })
  await c.sent(ada)
  await make.assignmentOverride({ activity_id: activityId, user_id: ada.id, max_attempts: 2 })
  // The file of the factory has a row only.
  await db.deleteFrom('files').where('name', '=', 'brief.txt').execute()

  const copy = await duplicateActivity(await t.ctxOf(teacher), await reload())
  expect(await load(copy.id)).toMatchObject({ word_limit: 200, grading_method: 'rubric' })
  const copied = await t.as(teacher).assignments.gradingForm({ activityId: copy.id })
  expect(copied).toMatchObject({ isUsed: false, form: { options: { preview: false }, criteria: [{ title: 'Argument', levels: [{ points: 0 }, { points: 4 }] }] } })
  expect(copied.form.criteria[0]?.id).not.toBe(criterion.id)
  for (const table of ['submissions', 'assignment_overrides'] as const) expect(await db.selectFrom(table).select('id').where('activity_id', '=', copy.id).execute()).toEqual([])
})

test('a reset takes the work and keeps the assignment', async () => {
  const { ada, ben, teacher, make, activityId, course, t, db } = c
  await c.handIn(ada, 'Text', [await c.upload(ada, 'a.txt')])
  await t.as(ada).assignments.comment({ submissionId: (await c.work(ada)).id, body: 'Hello' })
  const group = await make.groupOf(course, [ben])
  await make.assignmentOverride({ activity_id: activityId, user_id: ada.id })
  await make.assignmentOverride({ activity_id: activityId, group_id: group.id })
  expect(await assignmentType.submitters(t.ctx, await reload())).toEqual([ada.id])
  await assignmentType.reset(await t.ctxOf(teacher), await reload())
  expect(await c.works()).toEqual([])
  expect(await db.selectFrom('files').select('id').execute()).toEqual([])
  expect(await db.selectFrom('assignment_overrides').select('group_id').execute()).toEqual([{ group_id: group.id }])
  expect((await load()).accepts_text).toBe(true)
})

test('"Your data" has the own work and comments, and nothing of others', async () => {
  const { ada, ben, t } = c
  const sent = await c.sent(ada, { body: 'My essay' })
  await c.sent(ben, { body: 'Not hers' })
  await t.as(ada).assignments.comment({ submissionId: sent.id, body: 'A question' })
  await t.as(c.teacher).assignments.comment({ submissionId: sent.id, body: 'An answer' })
  expect(await ownData(t.ctx, ada.id)).toMatchObject({ submissions: [{ text: 'My essay', number: 1 }], submission_comments: [{ body: 'A question' }] })
})

describe('overrides', () => {
  const save = (given: object = {}, by = c.teacher) =>
    c.t
      .as(by)
      .assignments.saveOverride({ activityId: c.activityId, kind: 'user', id: null, who: c.ada.id, opens_at: null, due_at: null, closes_at: null, max_attempts: null, ...given })
  const read = (kind: 'user' | 'group' = 'user') => c.t.as(c.teacher).assignments.overrides({ activityId: c.activityId, kind })

  test('are added, changed and deleted', async () => {
    const { ada, ben, teacher, t, activityId } = c
    const due = from(9 * day)
    await save({ due_at: typed(due) })
    const { overrides, people } = await read()
    expect(overrides).toMatchObject([{ name: 'Ada First', due_at: due, typed: { due_at: typed(due) } }])
    expect(people).toEqual([{ id: ben.id, name: 'Ben Second' }])
    expect((await c.mine(ada)).deadline).toEqual(due)
    expect(await wrong(save({ max_attempts: 2 }))).toEqual({ who: 'There is already an override for them. Edit that one.' })

    const id = overrides[0]?.id ?? 0
    // Who it is for stays.
    await save({ id, who: ben.id, max_attempts: 3 })
    expect((await read()).overrides).toMatchObject([{ name: 'Ada First', due_at: null, max_attempts: 3 }])
    await t.as(teacher).assignments.deleteOverride({ activityId, id })
    expect((await read()).overrides).toEqual([])
    expect((await c.events('assignment.override_saved')).length + (await c.events('assignment.override_deleted')).length).toBe(3)
    expect(await wrong(save({ who: null, max_attempts: 1 }))).toEqual({ who: 'Choose a student.' })
    expect(await wrong(save())).toEqual({ who: 'Change at least one setting, or there is nothing to override.' })
  })

  test('have dates in the right order', async () => {
    const { ben, course, make } = c
    const group = await make.groupOf(course, [ben], { name: 'Red' })
    const forGroup = { kind: 'group', who: group.id }
    expect(await wrong(save({ ...forGroup, opens_at: typed(from(8 * day)) }))).toEqual({ due_at: 'The due date must be after the start date.' })
    expect(await wrong(save({ ...forGroup, closes_at: typed(from(day)) }))).toEqual({ closes_at: 'The cut-off date cannot be before the due date.' })
    expect(await wrong(save({ ...forGroup, due_at: '2026-02-31T10:00' }))).toHaveProperty('due_at')
    expect(await wrong(save({ ...forGroup, max_attempts: 0 }))).toHaveProperty('max_attempts')
    await save({ ...forGroup, opens_at: typed(from(-day)), closes_at: typed(from(8 * day)) })
    expect((await read('group')).overrides).toMatchObject([{ name: 'Red' }])
    expect((await read()).overrides).toEqual([])
  })

  test('are for people and groups of this course only', async () => {
    const { teacher, make, activityId, t, ada } = c
    const other = await make.assignment({}, {})
    const foreign = await make.assignmentOverride({ activity_id: other.id, user_id: ada.id, max_attempts: 5 })
    await refused(save({ who: (await make.user()).id, max_attempts: 1 }), 404)
    await refused(save({ who: teacher.id, max_attempts: 1 }), 404)
    await refused(save({ kind: 'group', who: (await make.group()).id, max_attempts: 1 }), 404)
    await refused(save({ id: foreign.id, max_attempts: 1 }), 404)
    await refused(t.as(teacher).assignments.deleteOverride({ activityId, id: foreign.id }), 404)
    await refused(save({ max_attempts: 1 }, c.assistant), 403)
  })
})

test('words, spans and the time that is left', () => {
  expect([wordsIn(''), wordsIn('  one\n two '), wordsIn("don't stop")]).toEqual([0, 2, 2])
  const now = new Date('2026-03-02T10:00:00Z')
  const at = (text: string) => new Date(`${text}Z`)
  expect(span(now, at('2026-03-04T13:30:00'))).toBe('2 days 3 hours')
  expect(timeRemaining(null, null, now)).toBeNull()
  expect(timeRemaining(at('2026-03-02T11:00:00'), null, now)).toEqual({ text: '1 hour remaining', tone: 'neutral' })
  expect(timeRemaining(at('2026-03-02T09:59:00'), null, now)).toEqual({ text: 'Overdue by 1 minute', tone: 'danger' })
  expect(timeRemaining(at('2026-03-02T11:00:00'), at('2026-03-02T10:30:00'), now)).toEqual({ text: 'Submitted 30 minutes early', tone: 'success' })
  expect(timeRemaining(at('2026-03-02T09:00:00'), at('2026-03-02T10:30:00'), now)).toEqual({ text: 'Submitted 1 hour 30 minutes late', tone: 'danger' })
})
