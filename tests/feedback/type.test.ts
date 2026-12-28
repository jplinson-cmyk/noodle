import { beforeEach, expect, test } from 'vitest'
import { makeScene, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

test('settings are saved, loaded and copied, and the promise about names is locked once people answered', async () => {
  const activity = await s.survey({ allows_many: true, next_url: ' https://example.com/next ', completion_message: 'Thanks' })
  const pace = await s.rated(activity)
  const gone = await s.item(activity, 'label')
  await s.t.as(s.teacher).feedback.deleteItem({ activityId: activity.id, itemId: gone })
  const settings = {
    is_anonymous: true,
    allows_many: true,
    notifies_staff: false,
    numbers_questions: true,
    shows_analysis: false,
    completion_message: 'Thanks',
    next_url: 'https://example.com/next',
  }
  expect(await s.type.load(s.as(s.teacher), activity)).toEqual(settings)

  // Nobody has answered, so it can still change.
  await s.edit(activity, { is_anonymous: false })
  await s.edit(activity, { is_anonymous: true, next_url: '', completion_message: '' })
  expect(await s.db.selectFrom('feedbacks').select(['next_url', 'completion_message']).executeTakeFirst()).toEqual({ next_url: null, completion_message: null })

  await s.answer(activity, s.student, { [pace]: 'b' })
  await expect(s.edit(activity, { is_anonymous: false })).rejects.toMatchObject(wrong({ 'settings.is_anonymous': 'People have already answered, so this cannot be changed.' }))
  await s.edit(activity, { shows_analysis: true })

  const copy = await s.make.activity({ section_id: s.section.id, type: 'feedback' })
  await s.type.duplicate(s.as(s.teacher), activity, copy)
  expect(await s.type.load(s.as(s.teacher), copy)).toEqual({ ...settings, next_url: '', completion_message: '', shows_analysis: true })
  expect((await s.items(copy)).map(({ prompt, choices }) => [prompt, choices.length])).toEqual([['How was the pace?', 2]])
  expect(await s.responses(copy)).toEqual([])
})

test('what the settings refuse', async () => {
  await expect(s.survey({ next_url: 'javascript:alert(1)' })).rejects.toMatchObject(wrong({ 'settings.next_url': 'Enter an address that starts with http:// or https://.' }))
  await expect(s.survey({ completion_message: 'a'.repeat(10_001) })).rejects.toMatchObject(wrong({ 'settings.completion_message': 'Use at most 10000 characters.' }))
  await expect(s.survey({}, { completion_rule: 'passed' })).rejects.toMatchObject(wrong({ completion_rule: 'Choose a condition from the list.' }))
})

test('the pages for staff', async () => {
  const activity = await s.survey()
  const assistant = await s.make.assistant(s.course)
  const at = `/activities/${activity.id}/feedback`
  const read = [
    { label: 'Analysis', url: `${at}/analysis` },
    { label: 'Responses', url: `${at}/responses` },
  ]
  expect(await s.type.staffLinks(activity, s.as(assistant))).toEqual(read)
  expect(await s.type.staffLinks(activity, s.as(s.teacher))).toEqual([{ label: 'Questions', url: `${at}/questions` }, { label: 'Templates', url: `${at}/templates` }, ...read])
})

test('a reset clears every answer and keeps the questions', async () => {
  const activity = await s.survey()
  const other = await s.survey()
  const pace = await s.rated(activity)
  await s.answer(activity, s.student, { [pace]: 'a' })
  await s.answer(other, s.student, { [await s.rated(other)]: 'a' })
  expect(await s.type.submitters(s.t.ctx, activity)).toEqual([s.student.id])

  await s.type.reset(s.t.ctx, activity)
  expect(await s.type.submitters(s.t.ctx, activity)).toEqual([])
  const tables = ['feedback_responses', 'feedback_answers', 'feedback_respondents'] as const
  const rows = await Promise.all(tables.map((table) => s.db.selectFrom(table).selectAll().execute()))
  // The other survey is as it was.
  expect(rows.map((all) => all.length)).toEqual([1, 1, 1])
  expect(await s.items(activity)).toHaveLength(1)
})
