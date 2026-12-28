import { beforeEach, expect, test } from 'vitest'
import type { Context } from '../../server/core/context.ts'
import { type Category, move, remove, save, setVisible, sort, tree } from '../../server/modules/courses/categories.ts'
import { makeScene, type Scene, wrong } from './scene.ts'

/** The pages that change categories belong to another part; the rules are here. */
let s: Scene
let top: Category
beforeEach(async () => {
  s = await makeScene()
  await s.t.db.updateTable('categories').set({ name: 'Zero', position: 0 }).where('id', '=', s.course.category_id).execute()
  top = await add('Science')
})
/** Each call is a request of its own. */
const ctx = (): Context => ({ ...s.t.ctx, memo: new Map() })
const add = (name: string, parent: Category | null = null, idnumber: string | null = null) =>
  save(ctx(), null, { name, parent_id: parent?.id ?? null, idnumber, description: null })
const put = (category: Category, parent: Category | null) =>
  save(ctx(), category, { name: category.name, idnumber: category.idnumber, description: null, parent_id: parent?.id ?? null })
const read = async (category: Category) => s.t.db.selectFrom('categories').selectAll().where('id', '=', category.id).executeTakeFirstOrThrow()
const paths = async () => (await tree(ctx())).map((branch) => branch.path)

test('the tree has every category under its full path, and a new one goes to the end', async () => {
  const biology = await add('Biology', top)
  await add('Art')
  await add('Cells', biology)
  expect(await paths()).toEqual(['Zero', 'Science', 'Science / Biology', 'Science / Biology / Cells', 'Art'])
  expect((await tree(ctx())).map(({ depth, first, last }) => [depth, first, last])).toEqual([
    [0, true, false],
    [0, false, false],
    [1, true, true],
    [2, true, true],
    [0, false, true],
  ])
})

test('moving up and down stops at the ends', async () => {
  const art = await add('Art')
  await move(ctx(), art, -1)
  expect(await paths()).toEqual(['Zero', 'Art', 'Science'])
  await move(ctx(), art, -1)
  await move(ctx(), art, -1)
  expect(await paths()).toEqual(['Art', 'Zero', 'Science'])
  await move(ctx(), top, 1)
  expect(await paths()).toEqual(['Art', 'Zero', 'Science'])
})

test('sorting is natural, and those without an ID number go last', async () => {
  for (const [name, idnumber] of [
    ['Year 10', 'b'],
    ['year 2', null],
    ['Year 1', 'A'],
  ] as const)
    await add(name, top, idnumber)
  const names = async () => (await tree(ctx())).filter((branch) => branch.depth === 1).map((branch) => branch.category.name)
  await sort(ctx(), top.id, 'name', false)
  expect(await names()).toEqual(['Year 1', 'year 2', 'Year 10'])
  await sort(ctx(), top.id, 'idnumber', true)
  expect(await names()).toEqual(['Year 10', 'Year 1', 'year 2'])
})

test('a category cannot sit inside itself, also when two people move two at the same moment', async () => {
  const biology = await add('Biology', top)
  await expect(put(top, biology)).rejects.toMatchObject({ cause: { fields: { parent_id: 'A category cannot sit inside itself.' } } })
  const art = await add('Art')
  const answers = await Promise.allSettled([put(top, art), put(art, top)])
  expect(answers.map((answer) => answer.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(await paths()).toHaveLength(4)
  await expect(add('Again', null, 'X').then(() => add('Twice', null, 'X'))).rejects.toMatchObject(wrong({ idnumber: 'Another category uses this ID number.' }))
})

test('two people who add categories with one ID number at the same moment: one of them reads why not', async () => {
  const answers = await Promise.allSettled([add('Art', null, 'X'), add('Music', null, 'X')])
  expect(answers.map((answer) => answer.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(answers.find((answer) => answer.status === 'rejected')).toMatchObject({ reason: { cause: { fields: { idnumber: 'Another category uses this ID number.' } } } })
})

test('hiding a category turns its courses into drafts, and showing it brings back those that were published', async () => {
  const { t, student } = s
  const biology = await add('Biology', top)
  await s.change({ category_id: biology.id })
  const draft = await t.make.course({ category_id: biology.id, is_published: false })
  await setVisible(ctx(), top, false)
  expect(await s.read()).toMatchObject({ is_published: false, hidden_by_category: true })
  expect(await s.read(draft.id)).toMatchObject({ is_published: false, hidden_by_category: false })
  expect((await tree(ctx())).filter((branch) => branch.hidden).map((branch) => branch.category.name)).toEqual(['Science', 'Biology'])
  await expect(setVisible(ctx(), await read(biology), true)).rejects.toMatchObject(wrong({ category: 'Show the category around Biology first.' }))

  const added = await t.make.student(s.course)
  await setVisible(ctx(), top, true)
  expect(await s.read()).toMatchObject({ is_published: true, hidden_by_category: false })
  expect((await s.read(draft.id)).is_published).toBe(false)
  await t.jobs.all()
  // Whoever came in meanwhile hears about it now.
  for (const person of [student, added]) expect(await t.notices(person)).toHaveLength(1)
})

test('moving a category into a hidden one hides its courses, too', async () => {
  const biology = await add('Biology', top)
  await s.change({ category_id: biology.id })
  const hidden = await add('Old')
  await setVisible(ctx(), hidden, false)
  await put(biology, hidden)
  expect(await s.read()).toMatchObject({ is_published: false, hidden_by_category: true })
  await put(await read(biology), null)
  expect(await s.read()).toMatchObject({ is_published: true, hidden_by_category: false })
})

test('a category is deleted when it is empty, or when its courses and categories move first', async () => {
  const { t } = s
  const biology = await add('Biology', top)
  const gone = await t.make.course({ category_id: top.id, deleted_at: new Date() })
  await expect(remove(ctx(), top)).rejects.toMatchObject(wrong({ category: expect.stringContaining('Deleted courses count too.') }))
  await expect(remove(ctx(), top, biology)).rejects.toMatchObject(wrong({ category: 'Choose a category outside the one you delete.' }))
  const art = await add('Art')
  await remove(ctx(), top, art)
  expect(await paths()).toEqual(['Zero', 'Art', 'Art / Biology'])
  expect((await s.read(gone.id)).category_id).toBe(art.id)
  await remove(ctx(), await read(biology))
  expect(await paths()).toEqual(['Zero', 'Art'])
  const log = await t.db.selectFrom('audit_events').select('name').where('name', 'like', 'category.%').orderBy('id').execute()
  expect(new Set(log.map((event) => event.name))).toEqual(new Set(['category.created', 'category.updated', 'category.deleted']))
})
