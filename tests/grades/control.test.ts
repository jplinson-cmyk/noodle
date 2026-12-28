import { beforeEach, expect, test, vi } from 'vitest'
import * as gradebook from '../../server/core/gradebook.ts'
import { type Grades, makeGrades, quizScores } from './scene.ts'

/* Overriding, locking, hiding and the order of the gradebook. */

let g: Grades
let quiz: gradebook.Item
beforeEach(async () => {
  g = await makeGrades()
  quiz = (await g.graded('quiz')).item
})
const asTeacher = () => g.as(g.teacher)
const refused = (field: string) => ({ cause: expect.objectContaining({ fields: { [field]: expect.any(String) } }) })
const gone = (hours: number) => new Date(Math.floor(Date.now() / 1000 + hours * 3600) * 1000)

type Column = Awaited<ReturnType<typeof gradebook.findCategory>>
const thing = async (what: { id: number }): Promise<gradebook.Thing> => ({ kind: 'item', node: await g.find(what.id) })
const category = (data: gradebook.CategoryData, old?: { id: number }) => gradebook.saveCategory(asTeacher(), g.course.id, data, old)
const again = (old: Column) => gradebook.findCategory(asTeacher(), old.id, old.course_id)
const group = async (old: Column): Promise<gradebook.Thing> => ({ kind: 'category', node: await again(old) })
const hide = async (what: gradebook.Thing, on = true) => gradebook.hide(asTeacher(), what, on)
const lock = async (what: gradebook.Thing, on = true) => gradebook.lock(asTeacher(), what, on)
const move = async (what: gradebook.Thing, into: number | null, place?: number) => gradebook.move(asTeacher(), what as Exclude<gradebook.Thing, { kind: 'grade' }>, into, place)

test('an override holds until it is cleared, and then the mark of the activity returns', async () => {
  const { item } = await g.graded('assignment')
  await g.mark(item, 60)
  await g.mark(item, 90, { source: 'gradebook' })
  expect(await g.grade(item)).toMatchObject({ points: 90, overridden: true })
  await expect(g.mark(item, 70)).rejects.toMatchObject(refused('points'))
  await g.mark(item, null, { source: 'gradebook' })
  expect(await g.grade(item)).toMatchObject({ points: 60, overridden: false })
})

test('an automatic mark replaces a zero given in bulk, but not a typed mark', async () => {
  await gradebook.fillZeros(asTeacher(), quiz, g.course)
  expect(await g.grade(quiz)).toMatchObject({ points: 0, is_filler: true })
  await g.automatic(quiz, 75)
  expect((await g.grade(quiz))?.points).toBe(75)
  await g.mark(quiz, 40, { source: 'gradebook' })
  await g.automatic(quiz, 100)
  expect((await g.grade(quiz))?.points).toBe(40)
})

test('feedback typed in the gradebook does not take over the mark of the activity', async () => {
  const { item } = await g.graded('assignment')
  const assistant = await g.make.assistant(g.course)
  await g.mark(item, 60)
  await g.mark(item, 60, { feedback: 'Well argued', markerId: assistant.id, source: 'gradebook' })
  expect(await g.grade(item)).toMatchObject({ points: 60, feedback: 'Well argued', overridden: false, graded_by: g.teacher.id })
  await g.mark(item, 70)
  expect((await g.grade(item))?.points).toBe(70)
  // An automatic mark stays automatic, and a real override stays an override.
  await g.automatic(quiz, 50)
  await g.mark(quiz, 50, { feedback: 'Nice', source: 'import' })
  await g.automatic(quiz, 80)
  expect(await g.grade(quiz)).toMatchObject({ points: 80, feedback: 'Nice' })
  await g.mark(quiz, 90, { source: 'gradebook' })
  await g.mark(quiz, 90, { feedback: 'Oral part added', markerId: assistant.id, source: 'gradebook' })
  expect(await g.grade(quiz)).toMatchObject({ overridden: true, graded_by: g.teacher.id })
})

test('nobody is told about a zero given in bulk until a real mark replaces it', async () => {
  await gradebook.fillZeros(asTeacher(), quiz, g.course)
  await hide(await thing(quiz))
  await hide(await thing(quiz), false)
  expect(await g.told()).toEqual([])
  await g.automatic(quiz, 0)
  expect(await g.told()).toEqual([g.student.id])
})

test('marking work in the gradebook takes it off the list of work to mark', async () => {
  const { activity, item } = await g.graded('assignment')
  const work = await g.make.submission({ activity_id: activity.id, user_id: g.student.id, status: 'submitted' })
  const status = async () => (await g.db.selectFrom('submissions').select('status').where('id', '=', work.id).executeTakeFirst())?.status
  await gradebook.fillZeros(asTeacher(), item, g.course)
  expect(await status()).toBe('submitted')
  await g.mark(item, 50, { source: 'gradebook' })
  expect(await status()).toBe('marked')
})

test('nobody changes a locked grade, and the quiz catches up after unlocking', async () => {
  quizScores.set(g.student.id, 80)
  await g.automatic(quiz, 50)
  await lock(await thing(quiz))
  await g.automatic(quiz, 80)
  expect((await g.grade(quiz))?.points).toBe(50)
  await expect(g.mark(quiz, 90, { source: 'gradebook' })).rejects.toMatchObject(refused('points'))
  await lock(await thing(quiz), false)
  expect((await g.grade(quiz))?.points).toBe(80)

  // One student's grade, and a date in the past, lock as well.
  await lock({ kind: 'grade', node: (await g.grade(quiz)) as gradebook.Grade })
  await g.automatic(quiz, 10)
  expect((await g.grade(quiz))?.points).toBe(80)
  await gradebook.updateItem(asTeacher(), quiz, { lock_after: gone(-1) })
  expect(gradebook.isLocked(await g.find(quiz.id))).toBe(true)
})

test('one hidden grade leaves the list and the total of the student', async () => {
  const item = await g.item({ title: 'Oral test' })
  await g.mark(item, 12.34)
  await hide({ kind: 'grade', node: (await g.grade(item)) as gradebook.Grade })
  const seen = await gradebook.listedFor(g.as(g.student), [g.course.id], g.student.id)
  expect(seen.map((one) => one.id)).toEqual([quiz.id])
  expect((await g.total(true)).percent).toBeNull()
  expect(await g.told()).toEqual([])
})

test('a hidden activity stays out of the list, unless the student has a mark for it', async () => {
  await g.change('activities', quiz.activity_id as number, { is_visible: false })
  const listed = async () => (await gradebook.listedFor(g.as(g.student), [g.course.id], g.student.id)).map((one) => gradebook.itemTitle(one))
  expect(await listed()).toEqual([])
  await g.automatic(quiz, 50)
  expect(await listed()).toEqual([quiz.activity?.title])
})

test('"hidden until" releases on time and tells students', async () => {
  const item = await g.item()
  await gradebook.updateItem(asTeacher(), item, { hidden_until: gone(1) })
  await g.mark(item, 50)
  await gradebook.releaseDue(g.as(null))
  expect((await g.find(item.id)).is_visible).toBe(false)
  expect(await g.told()).toEqual([])
  await g.t.at(gone(2))
  await g.t.jobs.run('grades-release-due')
  expect(await g.find(item.id)).toMatchObject({ is_visible: true, hidden_until: null })
  expect(await g.told()).toEqual([g.student.id])
})

test('one item that cannot be released does not keep the others hidden', async () => {
  const [broken, item] = [await g.item({ is_visible: false, hidden_until: gone(1) }), await g.item({ is_visible: false, hidden_until: gone(1) })]
  // Its scale is gone, so saving it is refused.
  await g.change('grade_items', broken.id, { type: 'scale', scale_id: null })
  await g.t.at(gone(2))
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  await gradebook.releaseDue(g.as(null))
  expect(said).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('could not be shown'))
  said.mockRestore()
  expect([(await g.find(broken.id)).is_visible, (await g.find(item.id)).is_visible]).toEqual([false, true])
})

test('categories move, nest and give back what is inside', async () => {
  const item = await g.item()
  const outer = await category({ name: 'Outer' })
  const inner = await category({ name: 'Inner', parent_id: outer.id })
  await move(await thing(item), inner.id)
  await expect(move(await group(outer), inner.id)).rejects.toMatchObject(refused('parent_id'))
  const foreign = await gradebook.saveCategory(asTeacher(), (await g.make.course()).id, { name: 'Elsewhere' })
  await expect(move(await thing(item), foreign.id)).rejects.toMatchObject(refused('category_id'))
  await expect(gradebook.findCategory(asTeacher(), foreign.id, g.course.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })

  await hide(await group(outer))
  expect([(await g.find(item.id)).is_visible, (await g.find(quiz.id)).is_visible]).toEqual([false, true])

  await gradebook.deleteCategory(asTeacher(), await again(inner))
  expect((await g.find(item.id)).category_id).toBe(outer.id)
  await gradebook.deleteCategory(asTeacher(), await again(outer))
  expect((await g.find(item.id)).category_id).toBeNull()

  await move(await thing(item), null, 0)
  expect((await gradebook.items(asTeacher(), [g.course.id])).map((one) => one.id)).toEqual([item.id, quiz.id])
})

test('a hidden or locked category passes that on to what is added later', async () => {
  const draft = await g.item({ is_visible: false })
  const until = gone(24)
  const homework = await category({ name: 'Homework' })
  await move(await thing(draft), homework.id)
  await category({ hidden_until: until, locked: true }, homework)
  expect(await again(homework)).toMatchObject({ is_visible: false, locked: true })

  const inside = await category({ name: 'Week one', parent_id: homework.id })
  const added = await gradebook.addManualItem(asTeacher(), g.course.id, { title: 'Essay', category_id: inside.id })
  await move(await thing(quiz), homework.id)
  for (const { id } of [added, quiz]) expect(await g.find(id)).toMatchObject({ is_visible: false, locked: true, hidden_until: until })

  // On the day, what was hidden without a date stays hidden.
  await g.t.at(gone(48))
  await gradebook.releaseDue(g.as(null))
  expect((await again(homework)).is_visible).toBe(true)
  expect((await g.find(added.id)).is_visible).toBe(true)
  expect(await g.find(draft.id)).toMatchObject({ is_visible: false, locked: true })

  // Releasing one item opens the categories around it, and unlocking works for everything inside.
  await hide(await group(homework))
  await hide(await thing(added), false)
  expect([(await again(inside)).is_visible, (await again(homework)).is_visible]).toEqual([true, true])
  await lock(await group(homework), false)
  expect([gradebook.isLocked(await g.find(added.id)), (await again(inside)).locked, (await again(homework)).locked]).toEqual([false, false, false])
})

test('one grade can be hidden until a date', async () => {
  await g.automatic(quiz, 50)
  await gradebook.flag(asTeacher(), quiz, g.student.id, { hidden_until: gone(1) })
  await gradebook.releaseDue(g.as(null))
  expect((await g.grade(quiz))?.is_hidden).toBe(true)
  await g.t.at(gone(2))
  await gradebook.releaseDue(g.as(null))
  expect(await g.grade(quiz)).toMatchObject({ is_hidden: false, hidden_until: null })
})

test('a course can keep totals from students while a grade is hidden', async () => {
  const item = await g.item({ is_visible: false })
  await g.automatic(quiz, 73)
  const shows = () => gradebook.showsTotals(g.as(g.student), g.course.id, g.student.id)
  expect(await shows()).toBe(true)
  await category({ hides_partial_total: true }, (await gradebook.tree(asTeacher(), g.course.id)).root)
  expect(await shows()).toBe(false)
  await hide(await thing(item), false)
  expect(await shows()).toBe(true)
  await gradebook.flag(asTeacher(), quiz, g.student.id, { is_hidden: true })
  expect(await shows()).toBe(false)
})

test('the course total is one row, however many people make it at once', async () => {
  await Promise.all(['One', 'Two', 'Three'].map((name) => category({ name })))
  const rows = await g.db.selectFrom('grade_categories').select(['name', 'parent_id', 'position']).where('course_id', '=', g.course.id).orderBy('position').execute()
  expect(rows.filter((row) => row.parent_id === null)).toHaveLength(1)
  expect(new Set(rows.filter((row) => row.parent_id !== null).map((row) => row.position)).size).toBe(3)
})
