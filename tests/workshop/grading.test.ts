import { sql } from 'kysely'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Activity } from '../../server/core/activities.ts'
import { flag, hide, items, record } from '../../server/core/gradebook.ts'
import { calculate, percentOf, send } from '../../server/modules/workshop/grading.ts'
import type { Criterion } from '../../server/modules/workshop/workshop.ts'
import type { Strategy } from '../../shared/workshop.ts'
import { makeScene, refused, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const itemOf = async (activity: Activity, second = false) => {
  const { workshop } = await s.place(activity)
  const item = (await items(s.t.ctx, [activity.course_id])).find((one) => (second ? one.id === workshop.assessment_item_id : one.activity_id === activity.id))
  if (!item) throw new Error('There is no such column.')
  return item
}

describe('one assessment', () => {
  const criterion = (id: number, values: Partial<Criterion> = {}): Criterion => ({
    ...{
      id,
      activity_id: 1,
      position: id,
      description: 'Any',
      max_points: 10,
      weight: 1,
      no_label: null,
      yes_label: null,
      created_at: new Date(),
      updated_at: new Date(),
      levels: [],
    },
    ...values,
  })
  const percent = (strategy: Strategy, criteria: Criterion[], points: number[], error_grades: Record<string, number> | null = null) =>
    percentOf(
      { strategy, criteria, error_grades },
      points.map((one, index) => ({ workshop_criterion_id: index + 1, points: one })),
    )

  test('counts by weight', () => {
    // (1 x 10/10 + 3 x 2/5) / 4
    expect(percent('accumulative', [criterion(1), criterion(2, { max_points: 5, weight: 3 })], [10, 2])).toBe(55)
  })

  test('counts mistakes', () => {
    const errors = (...points: number[]) => percent('errors', [criterion(1), criterion(2, { weight: 2 })], points, { 1: 70, 3: 10 })
    expect(errors(1, 1)).toBe(100)
    expect(errors(0, 1)).toBe(70)
    // Two mistakes are not in the table, so the nearest lower one counts.
    expect(errors(1, 0)).toBe(70)
    expect(errors(0, 0)).toBe(10)
    // Ten comes after nine, not after one.
    expect(percent('errors', [criterion(1, { weight: 10 })], [0], { 1: 90, 9: 20, 10: 5 })).toBe(5)
  })
})

test('comments give the full grade and must be written', async () => {
  const { t, teacher } = s
  const activity = await s.workshop({ strategy: 'comments', feedback_mode: 'required' })
  const { id } = await s.submit(activity, s.student)
  await s.phase(activity, 'assessment')
  const [first, second] = (await s.criteria(activity)).map((one) => String(one.id)) as [string, string]
  const api = t.as(teacher).workshop
  const one = { activityId: activity.id, id }
  await expect(api.assess({ ...one, answers: { [first]: { comment: 'Fine' }, [second]: { comment: ' ' } }, feedback: '' })).rejects.toMatchObject(
    wrong({ [`answers.${second}.comment`]: 'Fill in the comment for criterion 2.', feedback: 'Fill in the overall feedback.' }),
  )
  await api.assess({ ...one, answers: { [first]: { comment: 'Fine' }, [second]: { comment: 'Also fine' } }, feedback: 'Good' })
  expect(await s.assessments({ id })).toMatchObject([{ percent: 100, feedback: 'Good', weight: 1 }])
})

test('a rubric starts counting at its lowest level', async () => {
  const { t, teacher } = s
  const activity = await s.workshop({ strategy: 'rubric' })
  for (const { id } of await s.criteria(activity)) for (const points of [1, 2, 5]) await t.make.workshopLevel({ workshop_criterion_id: id, points })
  const { id } = await s.submit(activity, s.student)
  await s.phase(activity, 'assessment')
  const [first, second] = (await s.criteria(activity)) as [Criterion, Criterion]
  const assess = (level: number | undefined) =>
    t.as(teacher).workshop.assess({ activityId: activity.id, id, answers: { [first.id]: { level }, [second.id]: { level: second.levels[2]?.id } }, feedback: '' })

  await expect(assess(second.levels[0]?.id)).rejects.toMatchObject(wrong({ [`answers.${first.id}.level`]: 'Fill in the grade for criterion 1.' }))
  await assess(first.levels[1]?.id)
  // (1 + 4) of (4 + 4)
  expect(await s.assessments({ id })).toMatchObject([{ percent: 62.5 }])
})

test('the average uses weights and the best assessment sets the standard', async () => {
  const activity = await s.workshop()
  const third = await s.member('Cara Third')
  const work = await s.submit(activity, s.student)
  await s.review(activity, work, s.classmate, [8, 8])
  await s.review(activity, work, third, [2, 2])
  await s.review(activity, work, s.teacher, [8, 6])
  await s.db.updateTable('workshop_assessments').set({ weight: 2 }).where('user_id', '=', s.teacher.id).execute()

  await calculate(s.t.ctx, await s.workshopOf(activity))
  // (80 + 20 + 2 x 70) / 4
  expect(await s.submissions(activity)).toMatchObject([{ percent: 60 }])
  expect((await s.assessments(work)).map((one) => one.quality_percent)).toEqual([90, 50, 100])

  await s.set(activity, { strictness: 5 })
  await calculate(s.t.ctx, await s.workshopOf(activity))
  expect((await s.assessments(work)).map((one) => one.quality_percent)).toEqual([80, 0, 100])
})

test('two assessments are equally good', async () => {
  const activity = await s.workshop()
  const work = await s.submit(activity, s.student)
  await s.review(activity, work, s.classmate, [9, 9])
  await s.review(activity, work, await s.member('Cara Third'), [3, 3])
  await calculate(s.t.ctx, await s.workshopOf(activity))
  expect((await s.assessments(work)).map((one) => one.quality_percent)).toEqual([100, 100])
})

describe('closing', () => {
  const news = async () => {
    await s.t.jobs.all()
    return (await s.t.notices(s.student)).filter((one) => one.type === 'grade.released').length
  }

  test('sends both grades and tells each person once', async () => {
    const { student, classmate, teacher } = s
    const activity = await s.workshop()
    const nobody = await s.member('Dan Fourth')
    const theirs = await s.submit(activity, classmate)
    await s.review(activity, await s.submit(activity, student), classmate, [10, 8])
    await s.review(activity, theirs, teacher, [5, 5])
    await s.allocate(activity, theirs, student) // never done

    await s.phase(activity, 'closed')
    expect(await s.marks(activity, student)).toEqual({ submission: 72, assessment: 0 })
    expect(await s.marks(activity, classmate)).toEqual({ submission: 40, assessment: 20 })
    expect(await s.db.selectFrom('grades').select('id').where('user_id', '=', nobody.id).execute()).toEqual([])
    expect(await news()).toBe(2)

    // A new maximum moves the marks along.
    await s.edit(activity, { submission_points: 100 })
    expect((await s.marks(activity, student)).submission).toBe(90)
  })

  test('costs nothing for each student when it is done again', async () => {
    const activity = await s.workshop()
    const queries = async () => {
      const spy = vi.spyOn(s.db.getExecutor().constructor.prototype as { executeQuery: () => unknown }, 'executeQuery')
      await send(s.t.ctx, await s.place(activity))
      const count = spy.mock.calls.length
      spy.mockRestore()
      return count
    }
    await s.review(activity, await s.submit(activity, s.student), s.classmate, [5, 5])
    await queries()
    const few = await queries()
    expect(few).toBeGreaterThan(5)
    for (const n of [1, 2, 3, 4, 5, 6]) {
      await s.member(`Idle ${n}`)
      await s.review(activity, await s.submit(activity, await s.member(`Busy ${n}`)), s.classmate, [5, 5])
    }
    await queries()
    expect(await queries()).toBe(few)
    const { rows } = await sql<{ count: number }>`select count(*) as count from grades where grade_item_id = ${(await itemOf(activity)).id}`.execute(s.db)
    expect(rows).toEqual([{ count: 7 }])
  })

  test('leaves a mark that was typed in the gradebook', async () => {
    const activity = await s.workshop()
    await s.review(activity, await s.submit(activity, s.student), s.classmate, [6, 6])
    await record(s.as(s.teacher), await itemOf(activity), s.student.id, 77, { markerId: s.teacher.id, source: 'gradebook' })
    await s.phase(activity, 'closed')
    expect((await s.marks(activity, s.student)).submission).toBe(77)
  })

  test('takes a mark back when the work it was for is gone', async () => {
    const activity = await s.workshop()
    await s.review(activity, await s.submit(activity, s.student), s.classmate, [6, 6])
    await s.phase(activity, 'closed')
    await s.db.updateTable('workshop_assessments').set({ weight: 0 }).execute()
    await s.phase(activity, 'evaluation')
    await s.phase(activity, 'closed')
    expect((await s.marks(activity, s.student)).submission).toBeNull()
  })

  test('can finish the activity with the pass mark', async () => {
    const activity = await s.workshop({ pass_points: 40 }, { completion_rule: 'passed' })
    await s.review(activity, await s.submit(activity, s.student), s.classmate, [6, 6])
    await s.review(activity, await s.submit(activity, s.classmate), s.student, [2, 2])
    await s.phase(activity, 'closed')
    expect(await s.db.selectFrom('activity_completions').select('user_id').where('activity_id', '=', activity.id).execute()).toEqual([{ user_id: s.student.id }])
  })
})

test('staff correct the grade for assessing and its weight', async () => {
  const { t, teacher, classmate } = s
  const activity = await s.workshop()
  const work = await s.submit(activity, s.student)
  await s.review(activity, work, teacher, [5, 5])
  await s.review(activity, work, classmate, [10, 10])
  await s.phase(activity, 'evaluation')
  const [own, one] = await s.assessments(work)
  const at = { activityId: activity.id, id: work.id }
  const save = (assessmentId = 0, values: object = {}) => t.as(teacher).workshop.saveReview({ ...at, assessmentId, weight: 0, points: 15, feedback: 'Too kind', ...values })

  await expect(save(one?.id, { weight: 17 })).rejects.toThrow('Enter a whole number from 0 to 16.')
  await expect(save(one?.id, { points: 21 })).rejects.toMatchObject(wrong({ points: 'Enter a grade from 0 to 20.' }))
  // Nobody grades their own assessing.
  await expect(save(own?.id)).rejects.toMatchObject(refused())
  await save(one?.id)
  expect(await s.submissions(activity)).toMatchObject([{ percent: 50 }])

  await s.phase(activity, 'closed')
  expect((await s.marks(activity, classmate)).assessment).toBe(15)
  expect(await t.as(classmate).workshop.assessment(at)).toMatchObject({ quality: { points: 15, max: 20, feedback: 'Too kind' }, canAssess: false })
})

test('grades hidden in the gradebook are hidden here too', async () => {
  const { t, student, classmate } = s
  const activity = await s.workshop()
  const work = await s.submit(activity, student)
  await s.review(activity, work, classmate, [9, 9])
  await s.db.updateTable('workshop_assessments').set({ feedback: 'Lovely words', reviewer_feedback: 'Fair view' }).execute()
  await s.phase(activity, 'closed')
  const at = { activityId: activity.id, id: work.id }
  const author = async () => JSON.stringify([await t.as(student).workshop.submission(at), await t.as(student).workshop.home({ activityId: activity.id })])
  const assessor = async () => JSON.stringify(await t.as(classmate).workshop.assessment(at))
  const staff = () => s.as(s.teacher)

  expect(await author()).toMatch(/Lovely words.*"points":72/)
  expect(await assessor()).toContain('Fair view')

  await hide(staff(), { kind: 'item', node: await itemOf(activity) })
  await hide(staff(), { kind: 'item', node: await itemOf(activity, true) })
  expect(await author()).not.toMatch(/Lovely words|"points":72/)
  expect(await t.as(student).workshop.submission(at)).toMatchObject({ heldBack: true, assessments: [] })
  expect(await assessor()).not.toContain('Fair view')

  // Saving the settings does not show them again.
  await s.edit(activity, {})
  expect(await author()).not.toContain('Lovely words')

  await hide(staff(), { kind: 'item', node: await itemOf(activity) }, false)
  expect(await author()).toContain('Lovely words')
  await flag(staff(), await itemOf(activity), student.id, { is_hidden: true })
  expect(await author()).not.toMatch(/Lovely words|"points":72/)
})
