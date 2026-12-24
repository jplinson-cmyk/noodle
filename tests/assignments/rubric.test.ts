import { beforeEach, describe, expect, test } from 'vitest'
import { FORM_OPTIONS, type FormOptions } from '../../shared/advanced-grading.ts'
import { type Class, makeClass, refused, wrong } from './class.ts'

let c: Class
beforeEach(async () => {
  c = await makeClass()
})

const level = (points: number, body: string) => ({ points, body })
const rubric = (options: Partial<FormOptions> = {}) => ({
  name: 'Essay rubric',
  description: 'Two things count.',
  status: 'ready' as const,
  options: { ...FORM_OPTIONS, ...options },
  comments: [],
  criteria: [
    { title: 'Argument', levels: [level(0, 'None'), level(1, 'Some'), level(2, 'Strong')] },
    { title: 'Style', levels: [level(1, 'Plain'), level(2, 'Elegant')] },
  ],
})
/** The teacher writes this form, and markers use it from now on. */
async function use(method: 'rubric' | 'guide', data: object) {
  const api = c.t.as(c.teacher).assignments
  await api.setMethod({ activityId: c.activityId, method })
  await (method === 'rubric' ? api.saveRubric : api.saveGuide)({ activityId: c.activityId, ...data } as Parameters<typeof api.saveRubric>[0] & Parameters<typeof api.saveGuide>[0])
  return api.gradingForm({ activityId: c.activityId })
}

test('a rubric gives the mark, and the student sees the picks after release', async () => {
  const { ada, teacher, t } = c
  const { form } = await use('rubric', rubric({ comments: true, show_comments: true }))
  const [argument, style] = form.criteria
  expect((await c.mine(ada)).preview).toMatchObject({ criteria: [{ title: 'Argument' }, { title: 'Style' }] })

  const target = { submissionId: (await c.sent(ada)).id }
  const page = await c.grader(teacher, target)
  expect(page.form).toMatchObject({ method: 'rubric', takesComments: true })
  const pick = (one: number | undefined, two: number | undefined, comment?: string) => ({ [argument?.id ?? 0]: { level: one, comment }, [style?.id ?? 0]: { level: two } })
  expect(await wrong(c.give(teacher, target, { picks: pick(argument?.levels[1]?.id, undefined) }))).toEqual({ [`picks.${style?.id}`]: 'Choose a level.' })
  expect(await wrong(c.give(teacher, target, { picks: pick(style?.levels[1]?.id, style?.levels[1]?.id) }))).toHaveProperty(`picks.${argument?.id}`)
  await c.give(teacher, target, { points: 100, picks: pick(argument?.levels[2]?.id, style?.levels[0]?.id, 'Clear claim') })
  // 2 + 1 of 4, where 1 is the least anybody can get: (3 - 1) of (4 - 1).
  expect((await c.grade(ada))?.points).toBe(66.67)
  expect((await c.grader(teacher, target)).picks).toMatchObject(pick(argument?.levels[2]?.id, style?.levels[0]?.id, 'Clear claim'))
  expect(JSON.stringify(await c.mine(ada))).not.toContain('Clear claim')

  await t.as(teacher).assignments.release({ activityId: c.activityId })
  const { feedback, preview } = await c.mine(ada)
  expect(preview).toBeNull()
  expect(feedback?.grade).toBe('66.67 / 100.00')
  expect(JSON.stringify(feedback?.criteria)).toContain('Clear claim')
})

test('options decide what a student sees', async () => {
  const { ada, teacher } = c
  await c.setItem({ is_visible: true })
  const { form } = await use('rubric', rubric({ preview: false, show_points: false, comments: true }))
  expect((await c.mine(ada)).preview).toBeNull()
  const picks = Object.fromEntries(form.criteria.map((criterion) => [criterion.id, { level: criterion.levels[1]?.id, comment: 'Between us' }]))
  await c.give(teacher, { submissionId: (await c.sent(ada)).id }, { picks })
  const { feedback } = await c.mine(ada)
  expect(feedback?.criteria).toBeTruthy()
  expect(JSON.stringify(feedback)).not.toContain('Between us')
})

test('a marking guide adds the scores up', async () => {
  const { ada, teacher } = c
  const criteria = [
    { title: 'Content', max_points: 30, student_text: 'What you say', marker_text: 'Look for sources' },
    { title: 'Form', max_points: 10 },
  ]
  const { form } = await use('guide', { ...rubric(), criteria, comments: ['Show your sources.'] })
  expect(form.comments).toEqual(['Show your sources.'])
  // What is for markers never reaches a student.
  const home = JSON.stringify(await c.mine(ada))
  expect(home).toContain('What you say')
  expect(home).not.toMatch(/Look for sources|Show your sources/)
  const target = { submissionId: (await c.sent(ada)).id }
  const score = (one: number, two: number) => ({ [form.criteria[0]?.id ?? 0]: { points: one }, [form.criteria[1]?.id ?? 0]: { points: two } })
  expect(await wrong(c.give(teacher, target, { picks: score(31, 5) }))).toEqual({ [`picks.${form.criteria[0]?.id}`]: 'Enter a score from 0 to 30.' })
  await c.give(teacher, target, { picks: score(15, 5) })
  expect((await c.grade(ada))?.points).toBe(50)
})

describe('writing the form', () => {
  test('keeps what was used and lets go of the rest', async () => {
    const { ada, teacher, t, activityId } = c
    const { form } = await use('rubric', rubric())
    const picks = Object.fromEntries(form.criteria.map((criterion) => [criterion.id, { level: criterion.levels[0]?.id }]))
    await c.give(teacher, { submissionId: (await c.sent(ada)).id }, { picks })
    const save = (criteria: typeof form.criteria) => t.as(teacher).assignments.saveRubric({ ...rubric(), activityId, criteria })
    const [argument, style] = form.criteria
    if (!argument || !style) throw new Error('The rubric is not complete.')
    expect(await wrong(save([argument]))).toHaveProperty('criteria')
    expect(await wrong(save([argument, { ...style, levels: [...style.levels.slice(1), { ...level(5, 'New'), id: undefined as never }] }]))).toHaveProperty('criteria')
    await save([{ ...argument, title: 'Reasons', levels: argument.levels.slice(0, 2) }, style])
    const after = await t.as(teacher).assignments.gradingForm({ activityId })
    expect(after).toMatchObject({ isUsed: true, form: { criteria: [{ title: 'Reasons', levels: [{ body: 'None' }, { body: 'Some' }] }, { title: 'Style' }] } })
  })

  test('refuses forms that cannot work, and parts of another assignment', async () => {
    const { teacher, t, activityId, make, course } = c
    const save = (given: object, id = activityId) => t.as(teacher).assignments.saveRubric({ ...rubric(), ...given, activityId: id })
    expect(await wrong(save({ criteria: [] }))).toEqual({ criteria: 'Add at least one criterion.' })
    expect(await wrong(save({ name: ' ' }))).toHaveProperty('name')
    expect(await wrong(save({ criteria: [{ title: 'One', levels: [level(1, 'a')] }] }))).toEqual({ 'criteria.0.levels': 'A criterion needs at least two levels.' })
    expect(await wrong(save({ criteria: [{ title: 'One', levels: [level(1, 'a'), level(1, 'b')] }] }))).toEqual({
      'criteria.0.levels': 'Two levels of one criterion cannot have the same points.',
    })
    const other = await make.assignment({ course_id: course.id })
    const { form } = await use('rubric', rubric())
    await refused(save({ criteria: form.criteria }, other.id), 404)
    await c.setItem({ type: 'none' })
    expect(await wrong(t.as(teacher).assignments.setMethod({ activityId, method: 'guide' }))).toEqual({
      method: 'A rubric or guide needs an assignment that is graded with points.',
    })
  })

  test('a draft is not used, and switching keeps both forms', async () => {
    const { ada, teacher, t, activityId } = c
    await use('rubric', { ...rubric(), status: 'draft' })
    const target = { submissionId: (await c.sent(ada)).id }
    expect(await c.grader(teacher, target)).toMatchObject({ form: null, formIsMissing: true })
    expect((await c.mine(ada)).preview).toBeNull()
    await c.give(teacher, target, { points: 12 })
    const api = t.as(teacher).assignments
    await api.setMethod({ activityId, method: 'simple' })
    expect((await c.grader(teacher, target)).formIsMissing).toBe(false)
    await api.setMethod({ activityId, method: 'rubric' })
    expect((await api.gradingForm({ activityId })).form.name).toBe('Essay rubric')
  })
})

test('with the workflow, the state can change before the rubric is filled in', async () => {
  const { ada, teacher } = c
  await c.setAssignment({ workflow: true })
  const { form } = await use('rubric', rubric())
  const target = { submissionId: (await c.sent(ada)).id }
  await c.give(teacher, target, { state: 'in_marking' })
  expect((await c.work(ada)).status).toBe('submitted')
  const some = { [form.criteria[0]?.id ?? 0]: { level: form.criteria[0]?.levels[0]?.id } }
  expect(await wrong(c.give(teacher, target, { state: 'in_marking', picks: some }))).toHaveProperty(`picks.${form.criteria[1]?.id}`)
})

test('only teachers write forms', async () => {
  const { assistant, t, activityId } = c
  const api = t.as(assistant).assignments
  await refused(api.gradingForm({ activityId }), 403)
  await refused(api.saveRubric({ ...rubric(), activityId }), 403)
  await refused(api.setMethod({ activityId, method: 'rubric' }), 403)
})
