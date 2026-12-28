import { beforeEach, expect, test } from 'vitest'
import { files } from '../../server/core/files.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { movedChapters } from '../../shared/resources.ts'
import { makeScene, png, type Scene, status } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

/** A leading space makes a subchapter, a leading "-" hides it. */
async function book(titles: string[] = [], settings: Record<string, unknown> = {}, activity = {}) {
  const made = await s.add('book', { numbering: 'numbers', custom_titles: false, ...settings }, activity)
  for (const [position, title] of titles.entries()) {
    const plain = title.replace(/^[ -]+/, '')
    await s.t.make.bookChapter({
      activity_id: made.id,
      title: plain,
      body: `About ${plain}.`,
      position,
      is_subchapter: title.startsWith(' '),
      is_hidden: title.startsWith('-'),
    })
  }
  return made
}
type Book = { id: number }
const chapters = ({ id }: Book) => s.t.db.selectFrom('book_chapters').selectAll().where('activity_id', '=', id).orderBy('position').execute()
const titles = async (book: Book) => (await chapters(book)).map((chapter) => `${chapter.is_subchapter ? ' ' : ''}${chapter.title}`)
const idOf = async (book: Book, title: string) => (await chapters(book)).find((chapter) => chapter.title === title)?.id ?? 0
const read = (book: Book, chapterId: number | null = null, person = s.student) => s.t.as(person).resources.book({ activityId: book.id, chapterId })
const form = (given: Record<string, unknown> = {}) => ({ title: 'Shore', is_subchapter: false, body: 'Sand.', image: null, image_alt: '', ...given })
const add = (book: Book, given = {}, after: number | null = null) => s.t.as(s.teacher).resources.addChapter({ activityId: book.id, after, form: form(given) })
const refused = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403 } as const
const staff = { teacher: 'ok', manager: 'ok', administrator: 'ok' } as const

test('a teacher makes a book and adds chapters', async () => {
  const activity = await book([], { numbering: 'bullets' })
  expect(await read(activity)).toEqual({ numbering: 'bullets', custom_titles: false, chapters: [], current: null, finishes: false })
  await expect(book([], { numbering: 'roman' })).rejects.toMatchObject({ cause: { fields: { 'settings.numbering': expect.any(String) } } })

  const teacher = s.t.as(s.teacher).resources
  expect(await teacher.chapter({ activityId: activity.id, chapterId: null, after: null })).toEqual({ values: form({ title: '', body: '' }), mustBeMain: true })
  await expect(add(activity, { title: ' ' })).rejects.toThrow('Enter a title.')
  await expect(add(activity, { body: '' })).rejects.toThrow('Write some content or add an image.')
  // The first chapter is never a subchapter.
  const first = await add(activity, { is_subchapter: true })
  await add(activity, { title: 'Sand', is_subchapter: true })
  expect(await titles(activity)).toEqual(['Shore', ' Sand'])
  await teacher.changeChapter({ activityId: activity.id, chapterId: first, form: form({ title: 'Coast', is_subchapter: true }) })
  expect(await titles(activity)).toEqual(['Coast', ' Sand'])
  expect(await teacher.chapter({ activityId: activity.id, chapterId: first, after: null })).toMatchObject({ values: { title: 'Coast' }, mustBeMain: true })
})

test('students read one chapter at a time', async () => {
  const activity = await book(['Shore', ' Sand', 'Sea'])
  const row = { is_subchapter: false, own: false, hidden: false }
  const [shore, sand, sea] = [await idOf(activity, 'Shore'), await idOf(activity, 'Sand'), await idOf(activity, 'Sea')]
  expect(await read(activity)).toMatchObject({
    chapters: [
      { ...row, id: shore, title: 'Shore', number: '1' },
      { ...row, id: sand, title: 'Sand', number: '1.1', is_subchapter: true },
      { ...row, id: sea, title: 'Sea', number: '2' },
    ],
    current: { id: shore, body: 'About Shore.' },
  })
  expect((await read(activity, sand)).current?.body).toBe('About Sand.')
  await expect(read(activity, 999_999)).rejects.toMatchObject(status('NOT_FOUND'))
})

test('a book can be finished by reaching its last chapter', async () => {
  const activity = await book(['Shore', 'Sea', '-Secret'], {}, { completion_rule: 'submitted' })
  const [shore, sea] = [await idOf(activity, 'Shore'), await idOf(activity, 'Sea')]
  const finish = (chapterId: number, person = s.student) => s.t.as(person).resources.finishBook({ activityId: activity.id, chapterId })
  const done = () => s.t.db.selectFrom('activity_completions').select(['activity_id', 'user_id']).execute()

  expect([(await read(activity)).finishes, (await read(activity, sea)).finishes, (await read(activity, sea, s.teacher)).finishes]).toEqual([false, true, false])
  await expect(finish(await idOf(activity, 'Secret'))).rejects.toMatchObject(status('NOT_FOUND'))
  await expect(finish(shore)).rejects.toMatchObject(status('FORBIDDEN'))
  await finish(await idOf(activity, 'Secret'), s.teacher)
  expect(await done()).toEqual([])

  await finish(sea)
  expect(await done()).toEqual([{ activity_id: activity.id, user_id: s.student.id }])
  expect((await read(activity, sea)).finishes).toBe(false)
})

test('hidden chapters do not exist for students', async () => {
  const activity = await book(['Shore', '-Secret', ' Below secret', 'Sea'])
  const [secret, below] = [await idOf(activity, 'Secret'), await idOf(activity, 'Below secret')]
  const picture = await files.write(s.t.ctx, { to: ['book_chapter', below], collection: 'content', name: 'map.png', content: png, by: s.teacher.id })
  const print = (chapterId: number | null, person = s.student) => s.t.as(person).resources.printBook({ activityId: activity.id, chapterId })

  expect((await read(activity)).chapters.map(({ title, number }) => [title, number])).toEqual([
    ['Shore', '1'],
    ['Sea', '2'],
  ])
  for (const id of [secret, below]) {
    await expect(read(activity, id)).rejects.toMatchObject(status('NOT_FOUND'))
    await expect(print(id)).rejects.toMatchObject(status('NOT_FOUND'))
  }
  expect((await print(null)).chapters.map((chapter) => chapter.title)).toEqual(['Shore', 'Sea'])
  expect((await s.t.http(s.student).get(`/files/${picture.id}`)).statusCode).toBe(404)

  expect((await read(activity, secret, s.assistant)).current?.body).toBe('About Secret.')
  expect((await read(activity, null, s.assistant)).chapters.map(({ title, own, hidden }) => [title, own, hidden])).toEqual([
    ['Shore', false, false],
    ['Secret', true, true],
    ['Below secret', false, true],
    ['Sea', false, false],
  ])
  expect((await s.t.http(s.assistant).get(`/files/${picture.id}`)).statusCode).toBe(200)
  await s.t.as(s.teacher).resources.hideChapter({ activityId: activity.id, chapterId: secret, hidden: false })
  expect((await read(activity)).chapters).toHaveLength(4)
})

test('a chapter moves with its subchapters', async () => {
  const activity = await book(['A', ' A1', ' A2', 'B', ' B1', 'C'])
  const move = async (title: string, step: -1 | 1) => {
    await s.t.as(s.teacher).resources.moveChapter({ activityId: activity.id, chapterId: await idOf(activity, title), step })
    return (await titles(activity)).join()
  }
  expect(await move('B', -1)).toBe('B, B1,A, A1, A2,C')
  expect(await move('B', -1), 'already first').toBe('B, B1,A, A1, A2,C')
  expect(await move('A2', -1)).toBe('B, B1,A, A2, A1,C')
  expect(await move('A2', -1), 'a subchapter passes into the chapter above').toBe('B, B1, A2,A, A1,C')
  expect(await move('C', -1)).toBe('B, B1, A2,C,A, A1')
  expect(await move('A2', -1)).toBe('B, A2, B1,C,A, A1')
  expect(await move('A2', -1), 'a subchapter never comes first').toBe('B, A2, B1,C,A, A1')
  expect(await move('A', 1), 'already last').toBe('B, A2, B1,C,A, A1')
})

test('the page knows which moves lead somewhere', () => {
  const rows = [false, true, false].map((is_subchapter, id) => ({ id, is_subchapter }))
  const can = (id: number, step: -1 | 1) => movedChapters(rows, id, step) !== null
  expect([can(0, -1), can(0, 1), can(1, -1), can(1, 1), can(2, -1), can(2, 1), can(9, 1)]).toEqual([false, true, false, true, true, false, false])
})

test('new chapters go where the plus was pressed', async () => {
  const activity = await book(['A', ' A1', 'B'])
  const a = await idOf(activity, 'A')
  await add(activity, { title: 'New sub', is_subchapter: true }, a)
  await add(activity, { title: 'New main' }, a)
  await add(activity, { title: 'Last' })
  expect(await titles(activity)).toEqual(['A', ' New sub', ' A1', 'New main', 'B', 'Last'])
})

test('two teachers who add at the same moment leave no doubles', async () => {
  const activity = await book(['A'])
  await Promise.all([add(activity, { title: 'B' }), s.t.as(s.manager).resources.addChapter({ activityId: activity.id, after: null, form: form({ title: 'C' }) })])
  expect((await chapters(activity)).map((chapter) => chapter.position)).toEqual([0, 1, 2])
})

test('a deleted chapter takes its subchapters and pictures along', async () => {
  const activity = await book(['A', ' A1', 'B', ' B1', ' B2'])
  const remove = async (title: string) => s.t.as(s.teacher).resources.deleteChapter({ activityId: activity.id, chapterId: await idOf(activity, title) })
  const sub = await idOf(activity, 'A1')
  await files.write(s.t.ctx, { to: ['book_chapter', sub], collection: 'content', name: 'map.png', content: png, by: s.teacher.id })
  await remove('A')
  expect(await titles(activity)).toEqual(['B', ' B1', ' B2'])
  expect(await files.of(s.t.ctx, 'book_chapter', sub)).toEqual([])
  await remove('B1')
  expect(await titles(activity)).toEqual(['B', ' B2'])
  await remove('B')
  expect((await read(activity, null, s.teacher)).current).toBeNull()
})

test('a picture stays with its chapter as long as the text shows it', async () => {
  const activity = await book(['A', ' A1'])
  const chapterId = await idOf(activity, 'A1')
  const change = (given: Record<string, unknown>) =>
    s.t.as(s.teacher).resources.changeChapter({ activityId: activity.id, chapterId, form: form({ title: 'A1', is_subchapter: true, ...given }) })
  const image = await s.t.http(s.teacher).upload('map.png', png)
  await expect(change({ image })).rejects.toThrow('Describe the image for people who cannot see it.')
  await change({ body: '', image, image_alt: 'A map' })
  const [picture] = await files.of(s.t.ctx, 'book_chapter', chapterId)
  expect((await read(activity, chapterId)).current?.body).toBe(`![A map](/files/${picture?.id})`)

  await change({ body: 'No picture', is_subchapter: false })
  expect(await files.of(s.t.ctx, 'book_chapter', chapterId)).toEqual([])
  expect(await titles(activity)).toEqual(['A', 'A1'])
})

test('the print page holds the whole book or one chapter', async () => {
  const activity = await book(['Shore', ' Sand', 'Sea'], { custom_titles: true }, { intro: 'For the beach.' })
  const print = async (title?: string) => s.t.as(s.student).resources.printBook({ activityId: activity.id, chapterId: title ? await idOf(activity, title) : null })
  expect(await print()).toMatchObject({ course: s.course.title, title: 'Tides', intro: 'For the beach.', numbering: 'numbers', custom_titles: true })
  const bodies = async (title?: string) => (await print(title)).chapters.map((chapter) => chapter.body)
  expect(await bodies()).toEqual(['About Shore.', 'About Sand.', 'About Sea.'])
  expect(await bodies('Shore')).toEqual(['About Shore.', 'About Sand.'])
  expect(await bodies('Sand')).toEqual(['About Sand.'])
})

test('a copy has chapters and pictures of its own', async () => {
  const activity = await book(['A', ' A1', '-B'], { numbering: 'none' })
  const image = await s.t.http(s.teacher).upload('map.png', png)
  await s.t.as(s.teacher).resources.changeChapter({
    activityId: activity.id,
    chapterId: await idOf(activity, 'A1'),
    form: form({ title: 'A1', is_subchapter: true, image, image_alt: 'A map' }),
  })
  const ctx = await s.t.ctxOf(s.teacher)
  const copy = await duplicateActivity(ctx, activity)
  expect(await titles(copy)).toEqual(['A', ' A1', 'B'])
  const seen = await read(copy, await idOf(copy, 'A1'), s.teacher)
  const [picture] = await files.of(s.t.ctx, 'book_chapter', await idOf(copy, 'A1'))
  expect(seen).toMatchObject({ numbering: 'none', current: { body: `Sand.\n\n![A map](/files/${picture?.id})` } })
  expect(seen.chapters.map((chapter) => chapter.own)).toEqual([false, false, true])
  expect(await titles(activity)).toHaveLength(3)
  // Without its settings, such as after a restore that lost them, it can still be copied.
  await duplicateActivity(ctx, await s.t.make.activity({ type: 'book', course_id: s.course.id, section_id: s.section.id }))
})

test('who may read a book, and who may change it', async () => {
  const activity = await book(['A', 'B', 'C', 'D'])
  const [activityId, chapterId] = [activity.id, await idOf(activity, 'A')]
  const readers = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', ...staff } as const
  await s.expectRights((api) => api.resources.book({ activityId, chapterId: null }), readers)
  await s.expectRights((api) => api.resources.printBook({ activityId, chapterId: null }), readers)

  const table = { ...refused, ...staff }
  await s.expectRights((api) => api.resources.chapter({ activityId, chapterId: null, after: null }), table)
  await s.expectRights((api) => api.resources.chapter({ activityId, chapterId, after: null }), table)
  await s.expectRights((api) => api.resources.addChapter({ activityId, after: null, form: form() }), table)
  await s.expectRights((api) => api.resources.changeChapter({ activityId, chapterId, form: form({ title: 'A' }) }), table)
  await s.expectRights((api) => api.resources.moveChapter({ activityId, chapterId, step: 1 }), table)
  await s.expectRights((api) => api.resources.hideChapter({ activityId, chapterId, hidden: true }), table)
  await s.expectRights(async (api) => api.resources.deleteChapter({ activityId, chapterId: (await chapters(activity))[0]?.id ?? 0 }), table)
  await s.t.db.updateTable('activities').set({ is_visible: false }).where('id', '=', activityId).execute()
  await expect(read(activity)).rejects.toMatchObject(status('NOT_FOUND'))
})

test('chapters of another book are out of reach', async () => {
  const [mine, other] = [await book(['A']), await book(['Other'])]
  const [activityId, chapterId] = [mine.id, await idOf(other, 'Other')]
  const teacher = s.t.as(s.teacher).resources
  for (const call of [
    () => teacher.book({ activityId, chapterId }),
    () => teacher.printBook({ activityId, chapterId }),
    () => teacher.chapter({ activityId, chapterId, after: null }),
    () => teacher.chapter({ activityId, chapterId: null, after: chapterId }),
    () => teacher.addChapter({ activityId, after: chapterId, form: form() }),
    () => teacher.changeChapter({ activityId, chapterId, form: form() }),
    () => teacher.moveChapter({ activityId, chapterId, step: 1 }),
    () => teacher.hideChapter({ activityId, chapterId, hidden: true }),
    () => teacher.deleteChapter({ activityId, chapterId }),
  ]) {
    await expect(call(), String(call)).rejects.toMatchObject(status('NOT_FOUND'))
  }
  expect(await chapters(other)).toMatchObject([{ title: 'Other', is_hidden: false }])
  expect(await titles(mine)).toEqual(['A'])
  const page = await s.add('link', { url: 'https://example.com', display: 'auto' })
  await expect(teacher.chapter({ activityId: page.id, chapterId: null, after: null })).rejects.toMatchObject(status('NOT_FOUND'))
})
