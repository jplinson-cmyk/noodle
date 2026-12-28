import { beforeEach, expect, test } from 'vitest'
import { blankItem, type ItemForm, type ItemType } from '../../shared/feedback.ts'
import { invalid, makeScene, paces, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const options = (...texts: string[]) => texts.map((text, i) => ({ id: `o${i}`, text, value: i + 1 }))
/** The form sends the fields of every type; what is not of this one falls away. */
const form = (type: ItemType, values: object = {}) => ({ ...blankItem(type), ...values }) as ItemForm

test('every kind of question can be added and changed', async () => {
  const activity = await s.survey()
  const activityId = activity.id
  const api = s.t.as(s.teacher).feedback
  const save = (type: ItemType, values: object, itemId: number | null = null) => api.saveItem({ activityId, itemId, item: form(type, values) })
  const noBreak = wrong({ type: 'Add a question before the page break.' })
  const refused = (work: Promise<unknown>, field: string, message: string) => expect(work).rejects.toMatchObject(invalid(field, message))

  await expect(api.addPageBreak({ activityId })).rejects.toMatchObject(noBreak)
  await refused(save('choice', { choices: options('Red', 'Blue') }), 'item.prompt', 'Write the question.')
  await refused(save('choice', { prompt: 'Pick', choices: options('Red', '') }), 'item.choices.1.text', 'Write this option or remove it.')
  await refused(save('choice', { prompt: 'Pick', choices: options('Red') }), 'item.choices', 'Add at least two options.')
  await refused(save('choice', { prompt: 'Pick', choices: options('Red', ' Red') }), 'item.choices.1.text', 'Two options have the same text.')
  await save('choice', { prompt: ' Pick some ', style: 'checkbox', choices: options('Red', 'Blue') })
  await expect(save('rated', { prompt: 'Rate it', style: 'checkbox', choices: options('Red', 'Blue') })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await refused(save('rated', { prompt: 'Rate it', choices: [paces[0], { id: 'z', text: 'So so', value: null }] }), 'item.choices.1.value', 'Give this option a number.')
  await refused(save('numeric', { prompt: 'How old?', min: 10, max: 5 }), 'item.max', 'The highest number cannot be below the lowest.')
  await save('numeric', { prompt: 'How old?', min: 10, max: 99, is_required: true })
  await refused(save('short_text', { prompt: 'One word', max_length: 256 }), 'item.max_length', 'Use a whole number from 1 to 255.')
  await save('short_text', { prompt: 'One word', max_length: 20 })
  await save('long_text', { prompt: 'Tell us more', label: 'more' })
  await api.addPageBreak({ activityId })
  await expect(api.addPageBreak({ activityId })).rejects.toMatchObject(noBreak)
  await refused(save('label', {}), 'item.prompt', 'Write the text.')
  await save('label', { prompt: 'Nearly done' })
  await save('information', { shows: 'course' })
  await expect(save('nonsense' as ItemType, { prompt: 'x' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(save('page_break', {})).rejects.toMatchObject({ code: 'BAD_REQUEST' })

  const colours = [
    { id: 'o0', text: 'Red' },
    { id: 'o1', text: 'Blue' },
  ]
  const plain = { label: null, is_required: false, options: null }
  expect(await s.db.selectFrom('feedback_items').select(['type', 'prompt', 'label', 'is_required', 'options']).orderBy('position').execute()).toEqual([
    { ...plain, type: 'choice', prompt: 'Pick some', options: { style: 'checkbox', horizontal: false, choices: colours } },
    { ...plain, type: 'numeric', prompt: 'How old?', is_required: true, options: { min: 10, max: 99 } },
    { ...plain, type: 'short_text', prompt: 'One word', options: { max_length: 20 } },
    { ...plain, type: 'long_text', prompt: 'Tell us more', label: 'more' },
    { ...plain, type: 'page_break', prompt: '' },
    { ...plain, type: 'label', prompt: 'Nearly done' },
    { ...plain, type: 'information', prompt: '', options: { shows: 'course' } },
  ])

  const items = await s.items(activity)
  const [choice, numeric, short] = items.map(({ id }) => id) as [number, number, number]
  expect(items.at(-1)?.says).toBe('Astronomy')
  await save('numeric', { prompt: 'Your age?', min: 10 }, numeric)
  // The type of a question stays what it is.
  await expect(save('long_text', { prompt: 'x' }, numeric)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await api.moveItem({ activityId, itemId: numeric, by: -1 })).toEqual({ place: 1, of: 7 })
  expect(await api.moveItem({ activityId, itemId: numeric, by: -1 })).toEqual({ place: 1, of: 7 })
  await api.deleteItem({ activityId, itemId: short })
  await expect(api.deleteItem({ activityId, itemId: short })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const now = await s.items(activity)
  expect(now.map(({ prompt }) => prompt)).toEqual(['Your age?', 'Pick some', 'Tell us more', '', 'Nearly done', ''])
  expect(now.map(({ id }) => id).slice(0, 2)).toEqual([numeric, choice])
})

test('what Noodle 1 stored reads the same', async () => {
  const activity = await s.survey()
  await s.item(activity, 'numeric', { options: { min: '10', max: '99.5' } })
  await s.item(activity, 'numeric', { options: [] })
  await s.item(activity, 'rated', { options: { style: 'dropdown', choices: paces } })
  expect((await s.items(activity)).map(({ min, max, style, horizontal }) => [min, max, style, horizontal])).toEqual([
    [10, 99.5, 'radio', false],
    [null, null, 'radio', false],
    [null, null, 'dropdown', false],
  ])
})

test('an option that people picked stays', async () => {
  const activity = await s.survey()
  const itemId = await s.rated(activity)
  const activityId = activity.id
  const api = s.t.as(s.teacher).feedback
  const [slow, right] = paces as [object, object]
  const fast = { id: 'c', text: 'Too fast', value: 5 }
  const save = (...choices: object[]) => api.saveItem({ activityId, itemId, item: form('rated', { prompt: 'Pace?', choices }) })
  await save(slow, right, fast)
  await save(slow, right)
  expect(await api.questions({ activityId })).toMatchObject({ answered: false, items: [{ picked: [] }] })

  await s.answer(activity, s.student, { [itemId]: 'a' })
  expect(await api.questions({ activityId })).toMatchObject({ answered: true, items: [{ picked: ['a'] }] })
  await save(slow, right, fast)
  await expect(save(right, fast)).rejects.toMatchObject(wrong({ choices: 'People have picked this option, so it has to stay.' }))
  await save(slow, fast)
})

test('templates stay in their course unless they are shared with all', async () => {
  const activity = await s.survey()
  const activityId = activity.id
  const api = s.t.as(s.teacher).feedback
  await expect(api.saveTemplate({ activityId, title: 'Empty', everywhere: false })).rejects.toMatchObject(wrong({ title: 'This survey has no questions to save yet.' }))
  await s.rated(activity)
  await api.addPageBreak({ activityId })
  await s.item(activity, 'label')
  const elsewhere = await s.make.course()
  const foreign = await s.make.feedbackTemplate({ course_id: elsewhere.id, title: 'Foreign' })

  await expect(api.saveTemplate({ activityId, title: ' ', everywhere: false })).rejects.toMatchObject(invalid('title', 'Enter a name.'))
  await expect(api.saveTemplate({ activityId, title: 'All', everywhere: true })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await api.saveTemplate({ activityId, title: 'Mid-term', everywhere: false })
  const mine = await api.templates({ activityId })
  expect(mine).toEqual({ mayShare: false, answered: false, templates: [{ id: expect.any(Number), title: 'Mid-term', everywhere: false, questions: 1, mayDelete: true }] })
  const id = mine.templates[0]?.id as number

  await expect(api.useTemplate({ activityId, id: foreign.id, replace: false })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(api.deleteTemplate({ activityId, id: foreign.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await api.useTemplate({ activityId, id, replace: false })).toEqual({ title: 'Mid-term' })
  const types = async () => (await s.items(activity)).map(({ type }) => type)
  expect(await types()).toEqual(['rated', 'page_break', 'label', 'rated', 'page_break', 'label'])
  const answered = (await s.items(activity))[0]?.id as number
  await s.answer(activity, s.student, { [answered]: 'a' })
  await api.useTemplate({ activityId, id, replace: true })
  expect(await types()).toEqual(['rated', 'page_break', 'label'])
  // What people answered before is kept, and out of sight.
  expect(await s.db.selectFrom('feedback_answers').selectAll().where('feedback_item_id', '=', answered).execute()).toHaveLength(1)
  expect((await api.templates({ activityId })).answered).toBe(true)

  const admin = s.t.as(await s.make.administrator()).feedback
  await admin.saveTemplate({ activityId, title: 'For all', everywhere: true })
  const all = (await api.templates({ activityId })).templates
  expect(all.map(({ title, everywhere, mayDelete }) => [title, everywhere, mayDelete])).toEqual([
    ['For all', true, false],
    ['Mid-term', false, true],
  ])
  const shared = all[0]?.id as number
  await expect(api.deleteTemplate({ activityId, id: shared })).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await api.deleteTemplate({ activityId, id })
  await admin.deleteTemplate({ activityId, id: shared })
  expect((await api.templates({ activityId })).templates).toEqual([])
})

test('ids from another survey are not found', async () => {
  const activity = await s.survey()
  const other = await s.survey()
  const itemId = await s.rated(other)
  const { number } = await s.answer(other, s.student, { [itemId]: 'a' })
  const api = s.t.as(s.teacher).feedback
  const activityId = activity.id
  const tries = [
    () => api.saveItem({ activityId, itemId, item: form('rated', { prompt: 'x', choices: paces }) }),
    () => api.moveItem({ activityId, itemId, by: 1 }),
    () => api.deleteItem({ activityId, itemId }),
    () => api.response({ activityId, number }),
    () => api.deleteResponse({ activityId, number }),
  ]
  for (const work of tries) await expect(work()).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await s.items(other)).toHaveLength(1)
  expect(await s.responses(other)).toHaveLength(1)
})
