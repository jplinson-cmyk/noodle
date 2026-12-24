import { beforeEach, expect, test } from 'vitest'
import { openDatabase } from '../../server/modules/records/database.ts'
import { readList } from '../../server/modules/records/entries.ts'
import { key, makeScene, queriesOf, type Scene } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const everything = { search: '', sort: '', dir: null, waiting: false, filters: {}, group: null, page: 1 }

test('entries can be searched and sorted', async () => {
  const birds = await s.database()
  const name = await s.field(birds, 'Name')
  const weight = await s.field(birds, 'Weight', 'number')
  const colours = await s.field(birds, 'Colours', 'checkbox', { choices: ['Red', 'Dark red'] })
  const place = await s.field(birds, 'Place', 'menu', { choices: ['Wood', 'Woodland'] })
  const sheet = await s.field(birds, 'Sheet', 'file')
  await s.at('2026-03-10 09:00')
  const swan = await s.add(s.student, birds, { [key(name)]: 'Swan', [key(weight)]: '9', [key(colours)]: ['Dark red'], [key(place)]: 'Woodland' })
  await s.at('2026-03-10 10:00')
  await s.add(s.other, birds, { [key(name)]: 'eagle', [key(weight)]: '-5' })
  await s.at('2026-03-10 11:00')
  await s.add(s.other, birds, { [key(name)]: 'Duck', [key(weight)]: '10', [key(colours)]: ['Red'], [key(place)]: 'Wood' })
  const names = (input: Parameters<typeof s.list>[2] = {}) => s.column(s.student, birds, name, input)

  expect(await names()).toEqual(['Swan', 'eagle', 'Duck'])
  expect(await names({ sort: 'added', dir: 'desc' })).toEqual(['Duck', 'eagle', 'Swan'])
  expect(await names({ sort: String(weight.id) })).toEqual(['eagle', 'Swan', 'Duck'])
  expect(await names({ sort: String(weight.id), dir: 'desc' })).toEqual(['Duck', 'Swan', 'eagle'])
  expect(await names({ sort: String(name.id) })).toEqual(['Duck', 'eagle', 'Swan'])
  // Omar before Priya.
  expect(await names({ sort: 'author' })).toEqual(['eagle', 'Duck', 'Swan'])
  await s.at('2026-03-10 12:00')
  await s.save(s.student, birds, swan, { [key(name)]: 'Swan', [key(weight)]: '9', [key(colours)]: ['Dark red'], [key(place)]: 'Woodland' })
  expect(await names({ sort: 'changed' })).toEqual(['eagle', 'Duck', 'Swan'])
  // What no list has counts as nothing.
  for (const sort of [String(sheet.id), '1 desc; drop']) expect(await s.list(s.student, birds, { sort })).toMatchObject({ sort: 'added', total: 3 })

  expect(await names({ search: 'WAN' })).toEqual(['Swan'])
  expect(await names({ search: 'omar had' })).toEqual(['eagle', 'Duck'])
  expect(await names({ filters: { [key(colours)]: 'Red' } })).toEqual(['Duck'])
  expect(await names({ filters: { [key(weight)]: '9.0' } })).toEqual(['Swan'])
  expect(await names({ filters: { [key(weight)]: 'heavy' } })).toEqual([])
  expect(await names({ filters: { [key(place)]: 'Wood' } })).toEqual(['Duck'])
  expect(await names({ filters: { [key(name)]: 'a', [key(place)]: 'Woodland' } })).toEqual(['Swan'])
  expect(await names({ filters: { [key(sheet)]: '1', other: 'y' } })).toHaveLength(3)
  expect(await names({ search: 'zebra' })).toEqual([])
})

test('the teacher chooses the order that the list starts with', async () => {
  const birds = await s.database({ sort_descending: true })
  const name = await s.field(birds, 'Name')
  await s.set(birds, { sort_by: String(name.id) })
  for (const bird of ['Duck', 'Swan', 'Eagle']) await s.add(s.student, birds, { [key(name)]: bird })
  expect(await s.list(s.student, birds)).toMatchObject({ sort: String(name.id), dir: 'desc' })
  expect(await s.column(s.student, birds, name)).toEqual(['Swan', 'Eagle', 'Duck'])
  expect(await s.column(s.student, birds, name, { dir: 'asc' })).toEqual(['Duck', 'Eagle', 'Swan'])
})

test('signs with a meaning in the database are searched as they are', async () => {
  const birds = await s.database()
  const name = await s.field(birds, 'Name')
  const kinds = await s.field(birds, 'Kinds', 'checkbox', { choices: ['The "best" one', 'a_b', 'axb', 'C:\\dir!'] })
  await s.add(s.student, birds, { [key(name)]: 'Grew 50% here', [key(kinds)]: ['The "best" one', 'a_b'] })
  await s.add(s.other, birds, { [key(name)]: 'Weighs 500 grams', [key(kinds)]: ['axb', 'C:\\dir!'] })
  const found = (input: Parameters<typeof s.list>[2]) => s.column(s.student, birds, name, input)

  for (const one of ['a_b', 'The "best" one']) expect(await found({ filters: { [key(kinds)]: one } })).toEqual(['Grew 50% here'])
  expect(await found({ filters: { [key(kinds)]: 'C:\\dir!' } })).toEqual(['Weighs 500 grams'])
  expect(await found({ search: '50%' })).toEqual(['Grew 50% here'])
  expect(await found({ search: '_' })).toEqual(['Grew 50% here'])
  expect(await found({ filters: { [key(name)]: '50%' } })).toEqual(['Grew 50% here'])
})

test('a word where a number belongs, from a restored backup, does not break the list', async () => {
  const birds = await s.database()
  const weight = await s.field(birds, 'Weight', 'number')
  const ids = [await s.add(s.student, birds, { [key(weight)]: '4' }), await s.add(s.student, birds, { [key(weight)]: '3' })]
  await s.t.db
    .updateTable('record_values')
    .set({ value: 'heavy' })
    .where('record_id', '=', ids[1] as number)
    .execute()
  expect(await s.column(s.student, birds, weight, { sort: String(weight.id) })).toEqual(['heavy', '4'])
})

test('twenty on a page, and the single view goes from one to the next', async () => {
  const birds = await s.database({ needs_approval: true })
  const ids: number[] = []
  for (let i = 0; i < 21; i++) ids.push(await s.add(s.student, birds))
  expect(await s.list(s.student, birds)).toMatchObject({ total: 21, page: 1, entries: { length: 20 } })
  // Behind the last page is the last page.
  expect(await s.list(s.student, birds, { page: 9 })).toMatchObject({ page: 2, entries: [{ id: ids[20] }] })

  expect(await s.single(s.teacher, birds)).toMatchObject({ entry: { id: ids[20] }, older: ids[19], newer: null })
  expect(await s.single(s.student, birds, ids[1])).toMatchObject({ older: ids[0], newer: ids[2] })
  // Neighbours that somebody may not see are none.
  await s.t.as(s.teacher).records.approve({ activityId: birds.id, ids: [ids[3] as number, ids[7] as number], on: true })
  expect(await s.single(s.other, birds)).toMatchObject({ entry: { id: ids[7] }, older: ids[3], newer: null })
  expect(await s.single(s.other, await s.database())).toMatchObject({ entry: null, older: null, newer: null })
})

test('a long list does not ask the database for each entry', async () => {
  const birds = await s.database({ needs_approval: true, allows_comments: true }, { group_mode: 'visible' })
  const name = await s.field(birds, 'Name')
  const sheet = await s.field(birds, 'Sheet', 'file')
  await s.t.make.groupOf(s.course, [s.student, s.other])
  const count = async (user: typeof s.teacher) =>
    queriesOf(await s.t.ctxOf(user), async (ctx) => readList(ctx, await openDatabase(ctx, birds.id), { ...everything, search: 'bird' }))
  const add = async (user: typeof s.teacher) => s.add(user, birds, { [key(name)]: 'Bird', [key(sheet)]: await s.upload(user, 'a.txt', 'a') })

  await add(s.student)
  await add(s.other)
  const [teacher, student] = [await count(s.teacher), await count(s.student)]
  for (let i = 0; i < 4; i++) {
    await add(s.student)
    await add(s.other)
  }
  expect(await count(s.teacher)).toBe(teacher)
  expect(await count(s.student)).toBe(student)
})
