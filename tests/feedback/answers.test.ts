import { beforeEach, expect, test } from 'vitest'
import { startSwitch } from '../../server/rights/index.ts'
import { blankItem, type Given, type Item, numbersOf, pagesOf, readAnswers } from '../../shared/feedback.ts'
import { makeScene, paces, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const once = wrong({ answers: 'You have already answered these questions.' })

test('pages, numbers and the rules for each answer', () => {
  const make = (id: number, type: Item['type'], values: Partial<Item> = {}): Item => ({ ...blankItem(type), id, ...values })
  const number = make(2, 'numeric', { min: 1, max: 10 })
  const items = [make(1, 'page_break'), number, make(3, 'label'), make(4, 'page_break'), make(5, 'page_break'), make(6, 'long_text')]
  expect(pagesOf(items).map((page) => page.map(({ id }) => id))).toEqual([[2, 3], [6]])
  expect(pagesOf([make(1, 'page_break')])).toEqual([[]])
  expect(Object.fromEntries(numbersOf(items))).toEqual({ 2: 1, 6: 2 })

  /** What is stored, or what is wrong. */
  const check = (item: Item, ...all: Given[]) =>
    all.map((given) => {
      const { values, errors } = readAnswers([item], { [item.id]: given })
      return errors[`answers.${item.id}`] ?? values.get(item.id)
    })
  const [needed, unknown] = ['Answer this question.', 'Choose one of the options.']
  expect(check(number, '7', ' 2.5 ', '', ['7'])).toEqual([7, 2.5, null, null])
  expect(check(number, '0', '11')).toEqual(['That is under the lowest number, 1.', 'That is over the limit of 10.'])
  expect(check(number, 'seven', '1e999')).toEqual(['Enter a number.', 'Enter a number.'])
  expect(check(make(7, 'short_text', { max_length: 3, is_required: true }), '0', ' ab ', 'abcd', '  ', null)).toEqual(['0', 'ab', 'Use at most 3 characters.', needed, needed])
  expect(check(make(8, 'long_text'), 'a'.repeat(20_001))).toEqual(['Use at most 20000 characters.'])
  expect(check(make(9, 'choice', { choices: paces }), 'a', '', 'z', ['a', 'b'])).toEqual([['a'], null, unknown, unknown])
  expect(check(make(10, 'choice', { choices: paces, style: 'checkbox', is_required: true }), ['b', 'a', 'a'], [], ['a', 'z'])).toEqual([['a', 'b'], needed, unknown])
})

test('a student answers once, and what is wrong is not sent', async () => {
  const activity = await s.survey({ is_anonymous: false, completion_message: 'Many **thanks**', shows_analysis: true }, { completion_rule: 'submitted' })
  const activityId = activity.id
  const pace = await s.rated(activity, true)
  await s.item(activity, 'page_break')
  const number = await s.item(activity, 'numeric', { options: { min: 1, max: 10 } })
  const several = await s.item(activity, 'choice', { options: { style: 'checkbox', choices: paces } })
  const blank = await s.item(activity, 'long_text')
  const course = await s.item(activity, 'information', { options: { shows: 'course' } })
  const api = s.t.as(s.student).feedback

  const home = { staff: false, mayEdit: false, questions: 4, anonymous: false, answered: false, mayAnswer: true, maySeeResults: false }
  expect(await api.home({ activityId })).toEqual(home)
  const form = await api.form({ activityId })
  expect(form).toMatchObject({ preview: false, mayAnswer: true, anonymous: false, numbered: true })
  expect(form.items.map(({ type }) => type)).toEqual(['rated', 'page_break', 'numeric', 'choice', 'long_text', 'information'])
  // The message for afterwards is not told before.
  expect(JSON.stringify(form)).not.toContain('thanks')

  const send = (answers: Record<number, Given>) => api.send({ activityId, anonymous: false, answers })
  // Page by page: what is wrong further on is told when the pages before it are right.
  await expect(send({ [number]: '11' })).rejects.toHaveProperty('cause.fields', { [`answers.${pace}`]: 'Answer this question.' })
  await expect(send({ [pace]: 'a', [number]: '11' })).rejects.toHaveProperty('cause.fields', { [`answers.${number}`]: 'That is over the limit of 10.' })
  await expect(send({ [pace]: 'nope' })).rejects.toMatchObject(wrong({ [`answers.${pace}`]: 'Choose one of the options.' }))
  expect(await s.responses(activity)).toEqual([])

  // An answer to something that is no question here is not stored.
  const after = await send({ [pace]: 'b', [number]: '7', [several]: ['a', 'b'], [course]: 'Something else', 999999: 'x' })
  expect(after).toEqual({ message: 'Many **thanks**', nextUrl: null, showsResults: true })
  const [response] = await s.responses(activity)
  expect(response?.user_id).toBe(s.student.id)
  expect(await s.values(response?.id as number)).toEqual({ [pace]: ['b'], [number]: 7, [several]: ['a', 'b'], [blank]: null, [course]: 'Astronomy' })
  expect(await s.db.selectFrom('activity_completions').select('user_id').execute()).toEqual([{ user_id: s.student.id }])

  await expect(send({ [pace]: 'b' })).rejects.toMatchObject(once)
  expect(await api.home({ activityId })).toEqual({ ...home, answered: true, mayAnswer: false, maySeeResults: true })
  expect(await api.form({ activityId })).toMatchObject({ mayAnswer: false, items: [] })
  expect(await s.responses(activity)).toHaveLength(1)
})

test('two answers sent at the same moment are one', async () => {
  const activity = await s.survey()
  const pace = await s.rated(activity)
  const send = () => s.t.as(s.student).feedback.send({ activityId: activity.id, anonymous: true, answers: { [pace]: 'a' } })
  const results = await Promise.allSettled([send(), send(), send()])
  expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1)
  for (const one of results) if (one.status === 'rejected') expect(one.reason).toMatchObject(once)
  expect(await s.responses(activity)).toHaveLength(1)
})

test('an anonymous answer cannot be traced', async () => {
  await s.t.at('2026-12-01 14:35:10')
  const activity = await s.survey({ notifies_staff: true })
  const at = { activityId: activity.id }
  const pace = await s.rated(activity)
  const date = await s.item(activity, 'information', { options: { shows: 'date' } })
  const second = await s.make.teacher(s.course)
  const assistant = await s.make.assistant(s.course)
  const response = await s.answer(activity, s.student, { [pace]: 'a' })
  expect(response).toMatchObject({ user_id: null, submitted_at: new Date('2026-12-01T00:00:00Z') })
  expect(response.number).toBeGreaterThanOrEqual(1000)
  expect(await s.values(response.id)).toEqual({ [pace]: ['a'], [date]: '2026-12-01' })

  const api = s.t.as(s.teacher).feedback
  const entry = { name: 'Anonymous entry (1)', date: null }
  const list = await api.responses(at)
  expect(list).toMatchObject({ anonymous: true, closed: false, total: 1, rows: [{ ...entry, number: response.number, texts: ['Too slow', '2026-12-01'] }] })
  const one = await api.response({ ...at, number: response.number })
  expect(one).toMatchObject({ ...entry, before: null, after: null })
  const { body } = await s.t.http(s.teacher).get(`/activities/${activity.id}/feedback/export`)
  expect(body.split('\n').slice(0, 2)).toEqual(['\ufeffName,Date,"How was the pace?","A information question"', '"Anonymous entry (1)",,"Too slow",2026-12-01'])

  await s.t.jobs.all()
  const told = await s.t.notices(s.teacher)
  expect(told).toMatchObject([{ type: 'feedback.sent', title: 'Someone answered "How is it going?"', url: `/activities/${activity.id}/feedback/responses` }])
  const mails = await s.t.mails()
  expect(mails.map(({ to }) => to).sort()).toEqual([s.teacher.email, second.email].sort())
  expect([await s.t.notices(assistant), await s.t.notices(s.student)]).toEqual([[], []])

  // Nothing that anybody gets, and nothing in the log, leads to the student.
  const bells = await s.db.selectFrom('notifications').select('data').execute()
  expect(JSON.stringify([list, one, body, told, mails, bells])).not.toMatch(/Ada First|(sender|about)_id/)
  expect(await s.db.selectFrom('audit_events').select('name').where('user_id', '=', s.student.id).execute()).toEqual([])
  // That somebody has answered is known only to hold back a second answer.
  await expect(api.waiting(at)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('teachers hear who answered when names are recorded', async () => {
  const activity = await s.survey({ is_anonymous: false, notifies_staff: true })
  await s.answer(activity, s.student, { [await s.rated(activity)]: 'a' })
  await s.t.jobs.all()
  const title = 'Ada First answered "How is it going?"'
  expect(await s.t.notices(s.teacher)).toMatchObject([{ title }])
  const [mail] = await s.t.mails()
  expect(mail).toMatchObject({ to: s.teacher.email, subject: title })
  expect(mail?.text).toContain('Course: Astronomy')
})

test('a notice about a survey that was deleted meanwhile does not go out', async () => {
  const activity = await s.survey({ notifies_staff: true })
  await s.answer(activity, s.student, { [await s.rated(activity)]: 'a' })
  await s.db.updateTable('activities').set({ deleted_at: new Date() }).where('id', '=', activity.id).execute()
  await s.t.jobs.all()
  expect(await s.t.notices(s.teacher)).toEqual([])
})

test('a dropdown left blank is no answer, but a zero is', async () => {
  const activity = await s.survey()
  const menu = await s.item(activity, 'rated', { options: { style: 'dropdown', choices: paces } })
  const text = await s.item(activity, 'short_text')
  const { id } = await s.answer(activity, s.student, { [menu]: null, [text]: '0' })
  expect(await s.values(id)).toEqual({ [menu]: null, [text]: '0' })
})

test('a form opened under another promise is not sent', async () => {
  const activity = await s.survey()
  const pace = await s.rated(activity)
  const send = (anonymous: boolean) => s.t.as(s.student).feedback.send({ activityId: activity.id, anonymous, answers: { [pace]: 'a' } })
  await s.edit(activity, { is_anonymous: false })
  const changed = 'Your teacher changed whether names are recorded. Read the new note, then send your answers again.'
  await expect(send(true)).rejects.toMatchObject(wrong({ answers: changed }))
  expect(await s.responses(activity)).toEqual([])
  await send(false)
  expect(await s.responses(activity)).toMatchObject([{ user_id: s.student.id }])
})

test('more than one answer when that is allowed', async () => {
  const activity = await s.survey({ allows_many: true })
  const pace = await s.rated(activity)
  await s.answer(activity, s.student, { [pace]: 'a' })
  expect(await s.t.as(s.student).feedback.home({ activityId: activity.id })).toMatchObject({ answered: true, mayAnswer: true })
  await s.answer(activity, s.student, { [pace]: 'b' })
  expect(await s.responses(activity)).toHaveLength(2)
})

test('a teacher who tries out the student role leaves no answer', async () => {
  const activity = await s.survey()
  const pace = await s.rated(activity)
  const { feedback } = s.t.as(s.teacher)
  const activityId = activity.id
  const send = () => feedback.send({ activityId, anonymous: true, answers: { [pace]: 'a' } })
  await expect(send()).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await startSwitch(await s.t.ctxOf(s.teacher), s.course, 'student')
  expect(await feedback.form({ activityId })).toMatchObject({ preview: false, mayAnswer: false, items: [] })
  await expect(send()).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(await s.responses(activity)).toEqual([])
})
