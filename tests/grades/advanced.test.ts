import { beforeEach, expect, test } from 'vitest'
import type { Activity } from '../../server/core/activities.ts'
import { activeForm, copyForms, findForm, isUsed, markFrom, results, saveForm, storePicks } from '../../server/core/advanced-grading.ts'
import { FORM_OPTIONS, type FormMethod, type GuideData, guideSchema, type RubricData, rubricSchema } from '../../shared/advanced-grading.ts'
import { type Grades, makeGrades } from './scene.ts'

/* Rubrics and marking guides. */

let g: Grades
let activity: Activity
beforeEach(async () => {
  g = await makeGrades()
  ;({ activity } = await g.graded('assignment'))
})
const asTeacher = () => g.as(g.teacher)
const levels = (...points: number[]) => points.map((one) => ({ points: one, body: `Level ${one}` }))
const base = { name: 'Essay', description: null, status: 'ready' as const, options: FORM_OPTIONS, comments: [] }
const rubric: RubricData = { ...base, criteria: [{ title: 'Argument', levels: levels(0, 1, 2) }] }
const guide: GuideData = {
  ...{ ...base, comments: ['Well done', ' '] },
  criteria: [
    { title: 'Facts', student_text: 'Check your facts', marker_text: 'Only for markers', max_points: 20 },
    { title: 'Form', max_points: 20 },
  ],
}
async function save(method: FormMethod, data: RubricData | GuideData, to = activity) {
  await g.db.updateTable('assignments').set({ grading_method: method }).where('activity_id', '=', to.id).execute()
  return saveForm(asTeacher(), to.id, method, data)
}
const work = () => g.make.submission({ activity_id: activity.id, user_id: g.student.id, status: 'submitted' })
const refused = (...fields: string[]) => ({ cause: expect.objectContaining({ fields: Object.fromEntries(fields.map((field) => [field, expect.any(String)])) }) })

test('a rubric gives the mark on the scale of the assignment', async () => {
  const form = await save('rubric', {
    ...rubric,
    criteria: [
      { title: 'Argument', levels: levels(0, 1, 2) },
      { title: 'Style', levels: levels(1, 2) },
    ],
  })
  const [argument, style] = form.criteria
  if (!argument || !style) throw new Error('no criteria')
  const strong = argument.levels[2]?.id
  expect(() => markFrom(form, { [argument.id]: { level: strong } }, 100)).toThrow(expect.objectContaining(refused(`picks.${style.id}`)))
  // A level of another criterion.
  expect(() => markFrom(form, { [argument.id]: { level: strong }, [style.id]: { level: argument.levels[0]?.id } }, 100)).toThrow(
    expect.objectContaining(refused(`picks.${style.id}`)),
  )

  // Argument 0 to 2 and Style 1 to 2: 2 + 1 of 4, where 1 is the lowest possible.
  const picks = { [argument.id]: { level: strong }, [style.id]: { level: style.levels[0]?.id, comment: ' Shorter sentences ' } }
  const { points, rows } = markFrom(form, picks, 100)
  expect(points).toBe(66.67)
  expect(markFrom({ ...form, options: { ...form.options, keep_minimum: true } }, picks, 100).points).toBe(75)

  const { id } = await work()
  await storePicks(asTeacher(), id, rows)
  await storePicks(asTeacher(), id, rows)
  const stored = await results(asTeacher(), form, id)
  expect(stored[argument.id]).toMatchObject({ grading_level_id: strong, points: 2 })
  expect(stored[style.id]).toMatchObject({ points: 1, comment: 'Shorter sentences' })
  expect(await results(asTeacher(), form, null)).toEqual({})
})

test('a marking guide adds the scores up', async () => {
  const form = await save('guide', guide)
  const [facts, form2] = form.criteria
  if (!facts || !form2) throw new Error('no criteria')
  expect(form.comments).toEqual(['Well done'])
  const mark = (first: number) => markFrom(form, { [facts.id]: { points: first }, [form2.id]: { points: 5 } }, 100)
  expect(() => mark(21)).toThrow(expect.objectContaining(refused(`picks.${facts.id}`)))
  // 15 of 20 and 5 of 20, on a scale to 100.
  expect(mark(15)).toMatchObject({ points: 50, rows: [{ points: 15 }, { points: 5 }] })
})

test('used parts stay, and unused parts can go', async () => {
  const form = await save('rubric', rubric)
  const [argument] = form.criteria
  if (!argument) throw new Error('no criteria')
  expect(await isUsed(asTeacher(), form)).toBe(false)
  await storePicks(asTeacher(), (await work()).id, markFrom(form, { [argument.id]: { level: argument.levels[1]?.id } }, 100).rows)
  expect(await isUsed(asTeacher(), form)).toBe(true)

  const without = (index: number) => argument.levels.filter((_, at) => at !== index)
  await expect(save('rubric', { ...rubric, criteria: [{ ...argument, levels: without(1) }] })).rejects.toMatchObject(refused('criteria'))
  const renamed = await save('rubric', { ...rubric, criteria: [{ ...argument, title: 'New name', levels: without(2) }] })
  expect(renamed.criteria).toMatchObject([{ id: argument.id, title: 'New name', levels: [{ points: 0 }, { points: 1 }] }])
  await expect(save('rubric', { ...rubric, criteria: [{ title: 'Other', levels: levels(0, 1) }] })).rejects.toMatchObject(refused('criteria'))
})

test('ids from another assignment are a 404, and bad forms are refused', async () => {
  await save('rubric', rubric)
  const foreign = (await save('rubric', rubric, (await g.graded('assignment')).activity)).criteria[0]
  if (!foreign) throw new Error('no criteria')
  await expect(save('rubric', { ...rubric, criteria: [foreign] })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(save('rubric', { ...rubric, criteria: [{ title: 'Mine', levels: foreign.levels }] })).rejects.toMatchObject({ code: 'NOT_FOUND' })

  const errors = (criteria: unknown) => rubricSchema.safeParse({ ...rubric, criteria }).error?.issues.map((issue) => issue.path.join('.'))
  expect(errors([{ title: 'Same', levels: levels(0, 0) }])).toEqual(['criteria.0.levels'])
  expect(errors([{ title: ' ', levels: levels(-1, 1) }])).toEqual(['criteria.0.title', 'criteria.0.levels.0.points'])
  expect(guideSchema.safeParse({ ...guide, criteria: [{ title: 'Facts', max_points: 0 }] }).success).toBe(false)
})

test('a draft form is not used, and a copy brings both forms along', async () => {
  await save('rubric', rubric)
  await save('guide', { ...guide, status: 'draft' })
  expect(await activeForm(asTeacher(), activity)).toBeNull()
  await save('guide', guide)
  expect((await activeForm(asTeacher(), activity))?.method).toBe('guide')

  const { activity: copy } = await g.graded('assignment')
  await copyForms(asTeacher(), activity.id, copy.id)
  expect(await findForm(asTeacher(), copy.id, 'rubric')).toMatchObject({ status: 'ready', criteria: [{ title: 'Argument', levels: [{}, {}, {}] }] })
  expect(await findForm(asTeacher(), copy.id, 'guide')).toMatchObject({ comments: ['Well done'], criteria: [{ marker_text: 'Only for markers', max_points: 20 }, {}] })
})
