import { expect, test } from 'vitest'
import { file } from '../../server/rights/index.ts'
import type { Row } from '../kit/index.ts'
import { as, inDays, letter, letters, makeWorld, type World } from './world.ts'

/** What the file hangs on, who may open it, who may delete it. Letters: see world.ts. */
type Line = [name: string, make: (world: World) => Promise<Row<'files'>>, view: string, remove: string]

const attach = (w: World, attachable_type: string, id: number, collection = 'content') =>
  w.make.file({ attachable_type, attachable_id: id, collection, uploaded_by: w.people.teacher.id })
const cover = async (w: World, change: Parameters<World['courseWith']>[0] = {}) => {
  await w.courseWith({ is_published: true, ...change })
  return attach(w, 'course', w.course.id, 'cover')
}
const onPage = async (w: World, given: Parameters<World['page']>[0] = {}) => attach(w, 'activity', (await w.page(given)).id)
const onWork = async (w: World, collection: string, ...how: Parameters<World['submission']>) => attach(w, 'submission', (await w.submission(...how)).id, collection)

const lines: Line[] = [
  ['the cover of a course', cover, 'YYYYYn', 'YYYffn'],
  ['the cover of a course that anybody can join', (w) => cover(w, { self_enrolment: true }), 'YYYYYY', 'YYYfff'],
  ['the cover of an unpublished course', (w) => cover(w, { is_published: false }), 'YYYYnn', 'YYYfnn'],
  ['an activity', onPage, 'YYYYYn', 'YYYffn'],
  ['a hidden activity', (w) => onPage(w, { is_visible: false }), 'YYYYnn', 'YYYfnn'],
  ['an activity that is not open yet', (w) => onPage(w, { opens_at: inDays(1) }), 'YYYYfn', 'YYYffn'],
  ['a deleted activity', (w) => onPage(w, { deleted_at: new Date() }), 'nnnnnn', 'nnnnnn'],
  ['submitted work', (w) => onWork(w, 'work', 'submitted'), 'YYYYYn', 'fffffn'],
  ['a draft', (w) => onWork(w, 'work'), 'nnnnYn', 'ffffYn'],
  ['released feedback', (w) => onWork(w, 'feedback', 'marked'), 'YYYYYn', 'YYYYfn'],
  ['feedback that is not released', (w) => onWork(w, 'feedback', 'marked', { released: false }), 'YYYYnn', 'YYYYfn'],
  ['a post of the student', async (w) => attach(w, 'post', (await w.reply(w.student)).id), 'YYYYYn', 'YYYYYn'],
  ['a removed post', async (w) => attach(w, 'post', (await w.reply(w.student, { post: { deleted_at: new Date() } })).id), 'YYYYnn', 'fffffn'],
  ['a private file of the student', (w) => attach(w, 'user', w.student.id, 'private'), 'nnnnYn', 'nnnnnn'],
  ['the picture of the student', (w) => attach(w, 'user', w.student.id, 'avatar'), 'YYYYYn', 'nnnnnn'],
  ['something else of the student', (w) => attach(w, 'user', w.student.id), 'nnnnnn', 'nnnnnn'],
  ['a thing nobody knows', (w) => attach(w, 'spaceship', 1), 'nnnnnn', 'nnnnnn'],
]

test.each(lines)('the file of %s', async (_name, make, view, remove) => {
  const world = await makeWorld()
  const row = await make(world)
  expect(await letters(world, (ctx) => file.view(ctx, row))).toBe(view + view.at(-1))
  expect(await letters(world, (ctx) => file.delete(ctx, row))).toBe(remove + remove.at(-1))
})

test('a classmate opens neither the work nor the feedback of another student', async () => {
  const world = await makeWorld()
  const classmate = await world.classmate()
  for (const collection of ['work', 'feedback']) {
    expect(letter(await file.view(as(world.t, classmate), await onWork(world, collection, 'marked')))).toBe('n')
  }
})

test('access to files ends with the enrolment', async () => {
  const world = await makeWorld()
  const row = await onPage(world)
  await world.t.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', world.student.id).execute()
  expect(letter(await file.view(as(world.t, world.student), row))).toBe('n')
})
