import { beforeEach, expect, test } from 'vitest'
import * as gradebook from '../../server/core/gradebook.ts'
import { type Class, makeClass, wrong } from './class.ts'

let c: Class
let exam: { id: number }
let courseId: number
beforeEach(async () => {
  c = await makeClass()
  courseId = c.courseId
  exam = await c.item({ title: 'Paper exam' })
})
const api = () => c.as(c.teacher)
const audits = async (name: string) => (await c.t.db.selectFrom('audit_events').select('data').where('name', '=', name).execute()).map((row) => row.data)

test('letters follow the course, then the site', async () => {
  await gradebook.saveCategory(await c.t.ctxOf(c.teacher), courseId, { display: 'letter' }, { id: 0 })
  await c.mark(exam, 91)
  const text = async () => (await c.table()).students[0]?.marks[exam.id]?.text
  expect(await text()).toBe('A-')

  const save = (own: boolean, rows: [string, number | null][] = []) => api().saveLetters({ courseId, form: { own, rows: rows.map(([letter, lower]) => ({ letter, lower })) } })
  expect(await wrong(save(true, [['Pass', 50]]))).toEqual({ 'form.rows': 'One letter has to start at 0, so every grade gets a letter.' })
  expect(
    await wrong(
      save(true, [
        ['Pass', 50],
        ['Pass', 0],
        ['', 50],
      ]),
    ),
  ).toMatchObject({ 'form.rows.1.letter': 'This letter is there twice.', 'form.rows.2.letter': 'Enter a letter.', 'form.rows.2.lower': 'This percentage is there twice.' })
  // An empty row is left out.
  const rows: [string, number | null][] = [
    ['Pass', 50],
    ['', null],
    ['Fail', 0],
  ]
  await save(true, rows)
  expect(await text()).toBe('Pass')
  expect(await api().letters({ courseId })).toEqual({
    own: true,
    rows: [
      { letter: 'Pass', lower: 50 },
      { letter: 'Fail', lower: 0 },
    ],
  })
  expect(await audits('letters.changed')).toEqual([{ letters: { Pass: 50, Fail: 0 } }])
  // Two at the same moment leave one set.
  await Promise.all([save(true, rows), save(true, rows)])
  expect(await c.t.db.selectFrom('grade_letters').select('letter').execute()).toHaveLength(2)

  await save(false, rows)
  expect(await c.t.db.selectFrom('grade_letters').select('id').execute()).toEqual([])
  expect(await api().letters({ courseId })).toMatchObject({ own: false, rows: expect.arrayContaining([{ letter: 'A', lower: 93 }]) })

  const administrator = c.as(await c.t.make.administrator())
  expect(await wrong(administrator.saveLetters({ courseId: null, form: { own: false, rows: [] } }))).toHaveProperty('rows')
  await administrator.saveLetters({ courseId: null, form: { own: true, rows: [{ letter: 'Fine', lower: 0 }] } })
  expect(await text()).toBe('Fine')
})

test('a scale in use keeps its length and stays', async () => {
  const save = (scaleId: number | null, words: string, name = 'Effort') => api().saveScale({ courseId, scaleId, name, words, description: '' })
  expect(await wrong(save(null, 'Poor\n Poor \n'))).toEqual({ words: 'Write at least two different words, one on each line.' })
  await save(null, 'Poor\r\n Fair \n\nGreat')
  const { own } = await api().scales({ courseId })
  expect(own).toMatchObject([{ name: 'Effort', words: ['Poor', 'Fair', 'Great'], description: null }])
  const { id } = own[0] as { id: number }

  const effort = await c.item({ title: 'Class work', type: 'scale', scale_id: id, max_points: 3 })
  await c.type(effort, '3')
  const used = 'This scale is in use. You can rename its words, but not add or remove any.'
  expect(await wrong(save(id, 'Poor\nGreat'))).toEqual({ words: used })
  await save(id, 'Weak\nFair\nBrilliant')
  expect((await c.table()).students[0]?.marks[effort.id]?.text).toBe('Brilliant')

  const remove = () => api().deleteScale({ courseId, scaleId: id })
  await expect(remove()).rejects.toThrow('This scale is in use, so it cannot be deleted.')
  // The item can come back with its grades, so also after it was taken out.
  await api().deleteItem({ courseId, itemId: effort.id })
  await expect(remove()).rejects.toThrow('This scale is in use')
  await c.t.db.updateTable('grade_items').set({ scale_id: null }).where('id', '=', effort.id).execute()
  await remove()
  expect((await api().scales({ courseId })).own).toEqual([])
  expect(await audits('scale.deleted')).toEqual([{ name: 'Effort' }])
})

test('a course sees the scales of the site and cannot change them', async () => {
  const shared = await c.t.make.scale({ course_id: null, name: 'Taking part' })
  await c.t.make.scale({ name: 'Of another course', course_id: (await c.t.make.course()).id })
  const { own, shared: seen } = await api().scales({ courseId })
  expect([own, seen.map((scale) => scale.name)]).toEqual([[], ['Taking part']])
  await expect(api().saveScale({ courseId, scaleId: shared.id, name: 'Mine now', words: 'No\nYes', description: '' })).rejects.toThrow()
  const administrator = await c.as(await c.t.make.administrator()).scales({ courseId: null })
  expect(administrator).toMatchObject({ own: [{ name: 'Taking part' }], shared: [] })
})

test('outcomes are written by teachers and read by students', async () => {
  const { activity: quiz } = await c.graded('quiz', { title: 'Week one quiz' })
  const { activity: secret } = await c.graded('quiz', { title: 'Surprise quiz', is_visible: false })
  const scale = await c.t.make.scale({ course_id: null, name: 'Taking part' })
  const given = { name: 'Explains the water cycle', short_name: 'LO1', description: '', scale_id: scale.id, linked: [quiz.id, secret.id] }
  const save = (outcomeId: number | null, more: Partial<typeof given> = {}) => api().saveOutcome({ courseId, outcomeId, ...given, ...more })
  await save(null)
  await save(null, { name: 'Knows', short_name: 'LO0', linked: [] })

  const page = await api().outcomes({ courseId })
  expect(page).toMatchObject({ isStaff: true, choices: { scales: [{ name: 'Taking part' }], activities: [{ title: 'Surprise quiz' }, { title: 'Week one quiz' }] } })
  expect(page.outcomes).toMatchObject([
    { short_name: 'LO0', activities: [] },
    { short_name: 'LO1', scale: 'Taking part', activities: [{ title: 'Surprise quiz' }, { title: 'Week one quiz' }] },
  ])
  const read = await c.as(c.amina).outcomes({ courseId })
  expect(read).toMatchObject({ isStaff: false, choices: null, outcomes: [{}, { short_name: 'LO1', activities: [{ title: 'Week one quiz' }] }] })
  expect(JSON.stringify(read)).not.toContain('Surprise quiz')

  // A scale that was deleted since stays with the outcome that has it.
  const id = page.outcomes[1]?.id as number
  await c.t.db.updateTable('scales').set({ deleted_at: new Date() }).execute()
  await save(id, { linked: [quiz.id] })
  expect((await api().outcomes({ courseId })).outcomes[1]).toMatchObject({ scale: 'Taking part', activities: [{ id: quiz.id }] })
  expect(await wrong(save(null))).toHaveProperty('scale_id')
  expect(await wrong(save(null, { scale_id: null as never, linked: [(await c.t.make.quiz()).id] }))).toHaveProperty('linked')

  await api().deleteOutcome({ courseId, outcomeId: id })
  expect((await api().outcomes({ courseId })).outcomes).toHaveLength(1)
  expect(await c.t.db.selectFrom('activity_outcome').selectAll().execute()).toEqual([])
  expect(await audits('outcome.deleted')).toEqual([{ name: 'Explains the water cycle' }])
})
