import { beforeEach, describe, expect, test } from 'vitest'
import { type Activity, activityType } from '../../server/core/activities.ts'
import { deleteActivity, duplicateActivity, restoreActivity } from '../../server/core/outline.ts'
import { formInUse, formReady } from '../../server/modules/workshop/grading.ts'
import { workshop } from '../../server/modules/workshop/module.ts'
import { defaults, evenGrades, type FormInput, formSchema, mistakesIn, type Settings, strategies } from '../../shared/workshop.ts'
import { inDays, makeScene, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const ready = async (activity: Activity) => formReady(await s.workshopOf(activity), await s.criteria(activity))
const load = (activity: Activity) => activityType('workshop').load(s.as(s.teacher), activity) as Promise<Settings>

describe('the settings', () => {
  test('make a workshop in the setup phase with two hidden columns', async () => {
    const activity = await s.workshop({ submission_points: 60, assessment_points: 40 }, { title: 'Peer review' })
    expect(await s.workshopOf(activity)).toMatchObject({ phase: 'setup', strictness: 3 })
    expect(await s.item(activity)).toMatchObject({ max_points: 60, is_visible: false })
    expect(await s.second(activity)).toMatchObject({ max_points: 40, is_visible: false, title: 'Peer review (assessment)', activity_id: null })
  })

  test('survive loading and saving again', async () => {
    const given = {
      strategy: 'rubric',
      pass_points: 40,
      max_files: 3,
      late_submissions: true,
      submit_from: '2030-01-01T09:00',
      assess_from: '2030-01-02T10:00',
      conclusion: 'Well done',
    } as const
    const activity = await s.workshop(given)
    const before = await load(activity)
    expect(before).toEqual({ ...defaults, ...given })
    await s.edit(activity, {})
    expect(await load(activity)).toEqual(before)
    expect(await s.db.selectFrom('grade_items').select('id').execute()).toHaveLength(2)
  })

  test('that are impossible are refused', async () => {
    const activity = await s.workshop({}, { due_at: inDays(7) })
    const refuses = (settings: object, field: string) => expect(s.edit(activity, settings)).rejects.toMatchObject(wrong({ [`settings.${field}`]: expect.any(String) }))
    await refuses({ text_mode: 'off', files_mode: 'off' }, 'files_mode')
    await refuses(await s.at({ submit_from: inDays(8) }), 'submit_from')
    await refuses(await s.at({ assess_from: inDays(1) }), 'assess_from')
    await refuses(await s.at({ assess_from: inDays(9), assess_until: inDays(8) }), 'assess_until')
    await refuses(await s.at({ assess_until: inDays(6) }), 'assess_until')
    await refuses({ submission_points: 0 }, 'submission_points')
    await refuses({ pass_points: 81 }, 'pass_points')
    await refuses({ max_files: 8 }, 'max_files')
    await s.change(activity, { due_at: null })
    await refuses({ auto_switch: true }, 'auto_switch')
    expect(await load(activity)).toEqual(defaults)
  })

  test('cannot change the strategy once the form was used', async () => {
    const activity = await s.workshop()
    await s.review(activity, await s.submit(activity, s.student), s.classmate, [5, 5])
    await expect(s.edit(activity, { strategy: 'rubric' })).rejects.toMatchObject(
      wrong({ 'settings.strategy': 'The assessment form has already been used, so the grading strategy cannot change.' }),
    )
  })

  test('say what the gradebook refuses at their own fields', async () => {
    const activity = await s.workshop()
    await s.review(activity, await s.submit(activity, s.student), s.classmate, [10, 10])
    await s.phase(activity, 'closed')
    await expect(s.edit(activity, { submission_points: 50 })).rejects.toMatchObject(wrong({ 'settings.submission_points': expect.any(String) }))
    await expect(s.edit(activity, { assessment_points: 5 })).rejects.toMatchObject(wrong({ 'settings.assessment_points': expect.any(String) }))
    await expect(s.edit(activity, { assessment_points: 0 })).rejects.toMatchObject(
      wrong({ 'settings.assessment_points': 'Grades for assessing have already been given, so this cannot be 0.' }),
    )
  })
})

describe('the second column', () => {
  const gone = async (activity: Activity) => {
    const item = await s.second(activity)
    return item === undefined ? null : item.deleted_at !== null
  }

  test('follows the activity', async () => {
    const activity = await s.workshop()
    const renamed = await s.edit(activity, {}, { title: 'New name' })
    expect((await s.second(activity))?.title).toBe('New name (assessment)')
    const before = await s.second(activity)
    expect(await deleteActivity(s.as(s.teacher), renamed)).toBe(true)
    const row = () =>
      s.db
        .selectFrom('grade_items')
        .select('deleted_at')
        .where('id', '=', before?.id ?? 0)
        .executeTakeFirstOrThrow()
    expect((await row()).deleted_at).not.toBeNull()
    await restoreActivity(s.as(s.teacher), renamed)
    expect((await row()).deleted_at).toBeNull()
  })

  test('is not there without a grade for assessing', async () => {
    const activity = await s.workshop({ assessment_points: 0 })
    expect(await gone(activity)).toBeNull()
    await s.edit(activity, { assessment_points: 20 })
    expect(await gone(activity)).toBe(false)
    await s.edit(activity, { assessment_points: 0 })
    expect(await gone(activity)).toBe(true)
    expect((await load(activity)).assessment_points).toBe(0)
    await s.edit(activity, { assessment_points: 30 })
    expect(await s.second(activity)).toMatchObject({ deleted_at: null, max_points: 30 })
  })
})

describe('the assessment form', () => {
  const rows = {
    accumulative: { max_points: 10, weight: 2 },
    comments: {},
    errors: { weight: 2, no_label: '', yes_label: 'Fine' },
    rubric: { levels: [0, 4].map((points) => ({ definition: `Level ${points}`, points })) },
  }

  test('can be written for every strategy', async () => {
    const staff = s.t.as(s.teacher).workshop
    for (const strategy of strategies) {
      const activity = await s.workshop({ strategy }, {}, false)
      expect(await staff.form({ activityId: activity.id })).toEqual({ strategy, inUse: false, rows: [], error_grades: [] })
      const written = ['Second', 'First'].map((description) => ({ description, ...rows[strategy] }))
      const form = { strategy, rows: written, ...(strategy === 'errors' && { error_grades: [80, 50, 25, 0] }) } as FormInput
      await staff.saveForm({ activityId: activity.id, form })
      const saved = await staff.form({ activityId: activity.id })
      expect(saved).toMatchObject({
        rows: written.map((row) => ({ ...row, no_label: strategy === 'errors' ? '' : expect.any(String) })),
        error_grades: strategy === 'errors' ? [80, 50, 25, 0] : [],
      })
      expect((await s.workshopOf(activity)).error_grades).toEqual(strategy === 'errors' ? { 1: 80, 2: 50, 3: 25, 4: 0 } : null)
      expect(await ready(activity)).toBe(true)
      // Writing it again leaves nothing of the old one.
      await staff.saveForm({ activityId: activity.id, form: { ...form, rows: written.slice(1), ...(strategy === 'errors' && { error_grades: [50, 0] }) } as FormInput })
      expect((await s.criteria(activity)).map((one) => one.description)).toEqual(['First'])
    }
  })

  test('spreads the grades for mistakes evenly', () => {
    expect(evenGrades(3)).toEqual([67, 33, 0])
    expect(
      mistakesIn([
        { description: 'One', weight: 2 },
        { description: ' ', weight: 5 },
        { description: 'Two', weight: null },
      ]),
    ).toBe(2)
    const wrongLength = formSchema.safeParse({ strategy: 'errors', rows: [{ description: 'One', ...rows.errors }], error_grades: [50] })
    expect(wrongLength.error?.issues[0]?.message).toBe('Enter a grade for each number of mistakes.')
  })

  test('needs different levels in a rubric', async () => {
    const activity = await s.workshop({ strategy: 'rubric' }, {}, false)
    const levels = ['A', 'B'].map((definition) => ({ definition, points: 1 }))
    await expect(s.t.as(s.teacher).workshop.saveForm({ activityId: activity.id, form: { strategy: 'rubric', rows: [{ description: 'Only', levels }] } })).rejects.toThrow(
      'Add at least two levels with different points.',
    )
    expect(await s.criteria(activity)).toEqual([])
  })

  test('must fit a strategy chosen later', async () => {
    const activity = await s.workshop()
    expect(await ready(activity)).toBe(true)
    for (const [strategy, fits] of [
      ['rubric', false],
      ['errors', false],
      ['comments', true],
    ] as const) {
      await s.edit(activity, { strategy })
      expect([strategy, await ready(activity)]).toEqual([strategy, fits])
    }
    // A window that was open while somebody changed the strategy.
    const staff = s.t.as(s.teacher).workshop
    const form = { strategy: 'accumulative', rows: [{ description: 'Old', max_points: 10, weight: 1 }] } as const
    await expect(staff.saveForm({ activityId: activity.id, form: { ...form, rows: [...form.rows] } })).rejects.toMatchObject(
      wrong({ rows: expect.stringContaining('was changed') }),
    )
    expect(await ready(await s.workshop({}, {}, false))).toBe(false)
  })

  test('locks when someone has used it, also at the same moment', async () => {
    const { t, teacher, classmate } = s
    const activity = await s.workshop()
    const { id } = await s.submit(activity, s.student)
    await s.allocate(activity, { id }, classmate)
    await s.phase(activity, 'assessment')
    const save = () =>
      t.as(teacher).workshop.saveForm({ activityId: activity.id, form: { strategy: 'accumulative', rows: [{ description: 'Changed', max_points: 5, weight: 1 }] } })
    const answers = await s.answers(activity, [5, 5])
    const [saved, assessed] = await Promise.allSettled([save(), t.as(classmate).workshop.assess({ activityId: activity.id, id, answers, feedback: '' })])
    expect([saved.status, assessed.status].sort()).toEqual(['fulfilled', 'rejected'])
    if (assessed.status === 'rejected') await t.as(classmate).workshop.assess({ activityId: activity.id, id, answers: await s.answers(activity, [5]), feedback: '' })
    await expect(save()).rejects.toMatchObject(wrong({ rows: 'Someone has used this form in the meantime, so it can no longer change.' }))
    expect((await t.as(teacher).workshop.form({ activityId: activity.id })).inUse).toBe(true)
  })
})

test('a copy takes the form and the examples but no work', async () => {
  const { t, teacher, student } = s
  const activity = await s.workshop({ examples_mode: 'voluntary', strategy: 'errors' })
  await s.set(activity, { error_grades: JSON.stringify({ 1: 50, 2: 0 }), strictness: 5 })
  const upload = await t.http(teacher).upload('model.txt', 'text')
  const { id } = await t.as(teacher).workshop.saveExample({ activityId: activity.id, id: null, title: 'Model essay', body: 'Hello', uploads: [upload], removed: [] })
  const [example] = await s.submissions(activity)
  if (!example) throw new Error('There is no example.')
  await s.review(activity, example, teacher, [1, 0])
  await s.review(activity, example, student, [1, 1])
  await s.submit(activity, student)
  await s.phase(activity, 'submission')

  const copy = await duplicateActivity(s.as(teacher), activity)
  expect(await s.workshopOf(copy)).toMatchObject({ phase: 'setup', strictness: 5, error_grades: { 1: 50, 2: 0 }, scheduled_allocation: null })
  const criteria = await s.criteria(copy)
  expect(criteria.map((one) => one.description)).toEqual(['Clear structure', 'Good sources'])
  const work = await s.submissions(copy)
  expect(work).toMatchObject([{ title: 'Model essay', example_number: 1 }])
  expect(work[0]?.id).not.toBe(id)
  const assessments = await s.assessments({ id: work[0]?.id ?? 0 })
  expect(assessments).toMatchObject([{ user_id: teacher.id, weight: 1, percent: 50 }])
  const scores = await s.db
    .selectFrom('workshop_scores')
    .select('workshop_criterion_id')
    .where('workshop_assessment_id', '=', assessments[0]?.id ?? 0)
    .orderBy('id')
    .execute()
  expect(scores.map((one) => one.workshop_criterion_id)).toEqual(criteria.map((one) => one.id))
  expect((await t.as(teacher).workshop.submission({ activityId: copy.id, id: work[0]?.id ?? 0 })).work.files).toMatchObject([{ name: 'model.txt' }])
  expect((await s.workshopOf(copy)).assessment_item_id).not.toBe((await s.workshopOf(activity)).assessment_item_id)
})

test('a reset removes the work of people and keeps the form and the examples', async () => {
  const activity = await s.workshop({ examples_mode: 'voluntary' })
  const example = await s.example(activity)
  await s.review(activity, example, s.teacher, [8, 6])
  await s.review(activity, example, s.student, [1, 1])
  await s.review(activity, await s.submit(activity, s.student), s.classmate, [5, 5])
  await s.phase(activity, 'closed')
  await activityType('workshop').reset?.(s.as(s.teacher), activity)

  expect(await s.workshopOf(activity)).toMatchObject({ phase: 'setup' })
  expect((await s.submissions(activity)).map((one) => one.id)).toEqual([example.id])
  expect((await s.assessments(example)).map((one) => one.user_id)).toEqual([s.teacher.id])
  expect(await formInUse(s.t.ctx, activity.id)).toBe(true)
  expect([(await s.item(activity)).is_visible, (await s.second(activity))?.is_visible]).toEqual([false, false])
})

test('own data has the work and what was written about the work of others', async () => {
  const activity = await s.workshop()
  await s.submit(activity, s.classmate)
  await s.review(activity, await s.submit(activity, s.student, 'On rivers'), s.classmate, [5, 5])
  expect(await workshop.ownData(s.t.ctx, s.student.id)).toMatchObject({
    workshop_submissions: [{ workshop: 'Essay swap', title: 'On rivers', text: 'Text of On rivers' }],
    workshop_assessments_written: [],
  })
  expect(await workshop.ownData(s.t.ctx, s.classmate.id)).toMatchObject({ workshop_assessments_written: [{ assessed_at: expect.any(Date), feedback: null }] })
})
