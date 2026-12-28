import { expect, test } from 'vitest'
import { type Kit, makeKit } from '../kit/index.ts'

/** The page where site staff order categories and courses. */

const wrong = (field: string, message: string) => ({ cause: { fields: { [field]: expect.stringContaining(message) } } })
const gone = { code: 'NOT_FOUND' }
const form = { parent_id: null as number | null, name: 'Science', idnumber: null as string | null, description: null }
const courseIn = (t: Kit, id: number) =>
  t.db.selectFrom('courses').select(['category_id', 'is_published', 'hidden_by_category', 'deleted_at']).where('id', '=', id).executeTakeFirstOrThrow()

async function scene() {
  const t = await makeKit()
  const api = t.as(await t.make.manager()).directory
  const add = async (name: string, parent_id: number | null = null, idnumber: string | null = null) =>
    (await api.categories.save({ categoryId: null, form: { ...form, name, parent_id, idnumber } })).id
  const names = async () => (await api.categories.tree()).map((branch) => `${'-'.repeat(branch.depth)}${branch.name}`)
  return { t, api, add, names }
}

test('categories are added, renamed, ordered and nested', async () => {
  const { api, add, names } = await scene()
  await expect(add(' ')).rejects.toThrow('Fill in this field.')
  const science = await add('Science')
  const arts = await add('Arts')
  await add('Biology', science)
  expect(await names()).toEqual(['Science', '-Biology', 'Arts'])
  for (const step of [1, 1] as const) await api.categories.move({ categoryId: science, step })
  expect(await names()).toEqual(['Arts', 'Science', '-Biology'])
  await api.categories.move({ categoryId: science, step: -1 })
  await api.categories.save({ categoryId: arts, form: { ...form, name: 'Fine arts', parent_id: science } })
  expect(await names()).toEqual(['Science', '-Biology', '-Fine arts'])
  expect(await api.categories.form({ categoryId: arts })).toMatchObject({ values: { name: 'Fine arts', parent_id: science } })
})

test('a category does not sit inside itself, and two do not share an ID number', async () => {
  const { api, add } = await scene()
  const top = await add('Top', null, 'T1')
  const middle = await add('Middle', top)
  const bottom = await add('Bottom', middle)
  for (const parent_id of [top, bottom])
    await expect(api.categories.save({ categoryId: top, form: { ...form, parent_id } })).rejects.toMatchObject(wrong('parent_id', 'inside itself'))
  await expect(api.categories.save({ categoryId: top, form: { ...form, parent_id: 999 } })).rejects.toMatchObject(wrong('parent_id', 'Choose a category'))
  await expect(add('Other', null, 'T1')).rejects.toMatchObject(wrong('idnumber', 'Another category uses this ID number.'))
  // The form does not offer what cannot be.
  expect((await api.categories.form({ categoryId: middle })).parents).toEqual([{ value: top, label: 'Top' }])
})

test('hiding a category hides its courses, and showing it brings back only those', async () => {
  const { t, api, add } = await scene()
  const science = await add('Science')
  const biology = await add('Biology', science)
  const open = await t.make.course({ category_id: biology })
  const draft = await t.make.course({ category_id: biology, is_published: false })
  await api.categories.show({ categoryId: science, visible: false })
  expect(await courseIn(t, open.id)).toMatchObject({ is_published: false, hidden_by_category: true })
  expect((await api.categories.tree()).map(({ hidden, visible }) => ({ hidden, visible }))).toEqual([
    { hidden: true, visible: false },
    { hidden: true, visible: true },
  ])
  // Its category is hidden, so the course waits.
  expect(await api.courses.show({ courseId: draft.id, visible: true })).toEqual({ waits: true })
  await api.courses.show({ courseId: draft.id, visible: false })
  await api.categories.show({ categoryId: biology, visible: false })
  await expect(api.categories.show({ categoryId: biology, visible: true })).rejects.toMatchObject(wrong('category', 'Show the category around Biology first.'))
  await api.categories.show({ categoryId: science, visible: true })
  expect(await courseIn(t, open.id)).toMatchObject({ is_published: false })
  await api.categories.show({ categoryId: biology, visible: true })
  expect(await courseIn(t, open.id)).toMatchObject({ is_published: true, hidden_by_category: false })
  expect(await courseIn(t, draft.id)).toMatchObject({ is_published: false, hidden_by_category: false })
  expect(await api.courses.show({ courseId: draft.id, visible: true })).toEqual({ waits: false })
})

test('a category is deleted when it is empty, or its contents have somewhere to go', async () => {
  const { t, api, add, names } = await scene()
  const old = await add('Old')
  const inside = await add('Inside', old)
  const target = await add('Target')
  const course = await t.make.course({ category_id: old, deleted_at: new Date() })
  await expect(api.categories.remove({ categoryId: old, into: null })).rejects.toMatchObject(wrong('category', 'Old still holds courses or other categories.'))
  await expect(api.categories.remove({ categoryId: old, into: inside })).rejects.toMatchObject(wrong('category', 'outside the one you delete'))
  await expect(api.categories.remove({ categoryId: old, into: 999 })).rejects.toMatchObject(wrong('into', 'Choose a category'))
  await api.categories.remove({ categoryId: old, into: target })
  expect(await names()).toEqual(['Target', '-Inside'])
  expect((await courseIn(t, course.id)).category_id).toBe(target)
  await api.categories.remove({ categoryId: inside, into: null })
  await expect(api.categories.remove({ categoryId: inside, into: null })).rejects.toMatchObject(gone)
})

test('categories are sorted as people sort, those without an ID number last', async () => {
  const { api, add, names } = await scene()
  for (const [name, idnumber] of [
    ['Year 10', 'b'],
    ['year 9', null],
    ['Art', 'C'],
  ] as const)
    await add(name, null, idnumber)
  await api.categories.sort({ categoryId: null, by: 'name', descending: false })
  expect(await names()).toEqual(['Art', 'year 9', 'Year 10'])
  await api.categories.sort({ categoryId: null, by: 'idnumber', descending: false })
  expect(await names()).toEqual(['Year 10', 'Art', 'year 9'])
  await api.categories.sort({ categoryId: null, by: 'idnumber', descending: true })
  expect(await names()).toEqual(['Art', 'Year 10', 'year 9'])
  await expect(api.categories.sort({ categoryId: null, by: 'description' as never, descending: false })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

test('courses are found, moved, deleted and brought back', async () => {
  const { t, api, add } = await scene()
  const [science, hidden] = [await add('Science'), await add('Hidden')]
  await api.categories.show({ categoryId: hidden, visible: false })
  const stars = await t.make.course({ category_id: science, title: 'Stars', code: 'AST-1', id_number: 'X_1' })
  const moon = await t.make.course({ category_id: science, title: 'Moon', code: 'MON-1', is_published: false })
  await t.make.student(stars)
  await t.make.section({ course_id: stars.id })
  const titles = async (filters: Parameters<typeof api.courses.list>[0]) => (await api.courses.list(filters)).courses.map((course) => course.title)
  expect(await titles({ category: science })).toEqual(['Moon', 'Stars'])
  expect(await titles({ category: hidden })).toEqual([])
  expect(await titles({ q: 'ast' })).toEqual(['Stars'])
  expect(await titles({ q: '_' })).toEqual(['Stars'])
  expect(await titles({ status: 'hidden' })).toEqual(['Moon'])
  expect(await titles({ sort: 'code' })).toEqual(['Stars', 'Moon'])
  expect(await api.courses.details({ courseId: stars.id })).toMatchObject({ category: 'Science', people: 1, sections: 1, activities: 0, is_published: true })

  await expect(api.courses.move({ courses: [], category_id: hidden })).rejects.toThrow('Select at least one course.')
  await expect(api.courses.move({ courses: [stars.id], category_id: 999 })).rejects.toMatchObject(wrong('category_id', 'Choose a category'))
  await api.courses.move({ courses: [stars.id, moon.id], category_id: hidden })
  expect(await courseIn(t, stars.id)).toMatchObject({ category_id: hidden, is_published: false, hidden_by_category: true })

  await api.courses.remove({ courseId: stars.id })
  await expect(api.courses.details({ courseId: stars.id })).rejects.toMatchObject(gone)
  await expect(api.courses.restore({ courseId: moon.id })).rejects.toMatchObject(gone)
  expect(await titles({})).toEqual(['Moon'])
  expect(await titles({ status: 'deleted' })).toEqual(['Stars'])
  // While it was away its category was shown.
  await api.categories.show({ categoryId: hidden, visible: true })
  await api.courses.restore({ courseId: stars.id })
  expect(await courseIn(t, stars.id)).toMatchObject({ is_published: true, hidden_by_category: false, deleted_at: null })
})
