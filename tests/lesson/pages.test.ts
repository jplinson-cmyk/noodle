import { beforeEach, expect, test } from 'vitest'
import { pagesOf } from '../../server/modules/lesson/pages.ts'
import { newRow, type PageForm, pageTypes } from '../../shared/lesson.ts'
import { makeScene, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const titles = async (activityId: number) => (await pagesOf(s.t.ctx, activityId)).map((page) => page.title)

test('a teacher builds the pages', async () => {
  const activityId = (await s.lesson()).id
  const api = s.t.as(s.teacher).lesson
  const empty = async (type: string, after: number | null = null) => (await api.newPage({ activityId, type, after })).page
  for (const type of Object.keys(pageTypes)) expect(await empty(type)).toMatchObject({ type })
  await expect(empty('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(empty('content', 424242)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const add = async (type: string, after: number | null, values: Partial<PageForm>) => api.addPage({ activityId, after, page: { ...(await empty(type, after)), ...values } })

  await expect(add('content', null, {})).rejects.toThrow('Type a title.')
  await expect(add('content', null, { title: 'Welcome', answers: [newRow({ text: 'Go', jump: '424242' })] })).rejects.toMatchObject(
    wrong({ 'answers.0.jump': 'Choose where it leads.' }),
  )
  const welcome = await add('content', null, { title: '  Welcome  ' })
  const answers = [newRow({ text: 'Yes', points: 2 }), newRow({ text: 'No', jump: String(welcome) })]
  const pick = await add('choice', welcome, { title: 'Pick', body: 'Which one?', answers })
  await add('numeric', welcome, { title: 'Count', body: 'How many?', answers: [newRow({ text: '3:9', points: 1 })] })
  // The empty form already leads back to the start of the branch.
  expect((await empty('end_of_branch', pick)).answers[0]?.jump).toBe(String(welcome))
  await add('end_of_branch', pick, {})
  expect(await titles(activityId)).toEqual(['Welcome', 'Count', 'Pick', 'End of branch'])

  const { page, pages } = await api.page({ activityId, pageId: pick })
  expect(page).toMatchObject({ title: 'Pick', answers: [{ points: 2 }, { jump: String(welcome) }] })
  expect(pages).toHaveLength(4)
  await api.changePage({ activityId, pageId: pick, page: { ...page, title: 'Choose' } })
  await expect(api.changePage({ activityId, pageId: pick, page: { ...(await empty('end_of_branch')), type: 'end_of_cluster' } })).rejects.toMatchObject(
    wrong({ type: 'The kind of page cannot change.' }),
  )
  expect((await api.pages({ activityId })).pages.find((one) => one.id === pick)).toMatchObject({ title: 'Choose', answers: [{ leadsTo: 'Next page' }, { leadsTo: 'Welcome' }] })

  await api.movePage({ activityId, pageId: pick, by: -1 })
  await api.copyPage({ activityId, pageId: welcome })
  await api.deletePage({ activityId, pageId: (await pagesOf(s.t.ctx, activityId)).find((one) => one.title === 'Count')?.id as number })
  expect(await titles(activityId)).toEqual(['Welcome', 'Welcome (copy)', 'Choose', 'End of branch'])
  // Already the first one.
  await api.movePage({ activityId, pageId: welcome, by: -1 })
  expect((await titles(activityId))[0]).toBe('Welcome')

  const foreign = await s.page(await s.lesson(), 'content', 'Foreign')
  for (const call of [
    () => api.deletePage({ activityId, pageId: foreign }),
    () => api.page({ activityId, pageId: foreign }),
    () => api.copyPage({ activityId, pageId: foreign }),
    () => api.movePage({ activityId, pageId: foreign, by: 1 }),
    () => api.changePage({ activityId, pageId: foreign, page }),
    () => add('content', foreign, { title: 'Here' }),
  ])
    await expect(call()).rejects.toMatchObject({ code: 'NOT_FOUND' })
  // Nor can a jump lead there.
  await expect(add('content', null, { title: 'Out', answers: [newRow({ text: 'Go', jump: String(foreign) })] })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

test('a page goes where its neighbour was, also when that was deleted while the form was open', async () => {
  const activity = await s.lesson()
  await s.page(activity, 'content', 'One')
  const two = await s.page(activity, 'content', 'Two')
  await s.page(activity, 'content', 'Three')
  const api = s.t.as(s.teacher).lesson
  const { page } = await api.newPage({ activityId: activity.id, type: 'content', after: two })
  await api.deletePage({ activityId: activity.id, pageId: two })
  await api.addPage({ activityId: activity.id, after: two, page: { ...page, title: 'New' } })
  expect(await titles(activity.id)).toEqual(['One', 'New', 'Three'])
})

test('a jump to a page that was deleted leads to the next one', async () => {
  const activity = await s.lesson()
  const start = await s.page(activity, 'content', 'Start')
  const gone = await s.page(activity, 'content', 'Gone')
  const api = s.t.as(s.teacher).lesson
  const at = { activityId: activity.id, pageId: start }
  const { page } = await api.page(at)
  await api.changePage({ ...at, page: { ...page, answers: [newRow({ text: 'Go', jump: String(gone) })] } })
  await api.deletePage({ activityId: activity.id, pageId: gone })
  expect((await api.page(at)).page.answers[0]?.jump).toBe('next')
  expect((await api.pages({ activityId: activity.id })).pages[0]?.answers[0]?.leadsTo).toBe('Next page')
})

test('the list says when students have been here', async () => {
  const activity = await s.lesson()
  await s.choice(activity, 'one')
  const list = () => s.t.as(s.teacher).lesson.pages({ activityId: activity.id })
  await s.play(activity, s.teacher)
  expect((await list()).attempted).toBe(false)
  await s.play(activity)
  expect((await list()).attempted).toBe(true)
})
