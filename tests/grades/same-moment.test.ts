import { beforeEach, expect, test } from 'vitest'
import { importGrades } from '../../server/core/grade-files.ts'
import * as gradebook from '../../server/core/gradebook.ts'
import type { Row } from '../kit/index.ts'
import { type Grades, makeGrades, quizScores } from './scene.ts'

/* Two people who change the gradebook at once: neither may lose a mark or stop the other with a deadlock. */

let g: Grades
let classmate: Row<'users'>
beforeEach(async () => {
  g = await makeGrades()
  classmate = await g.make.student(g.course)
})
const asTeacher = () => g.as(g.teacher)
const rows = (points: string) => [
  [g.student.email, points],
  [classmate.email, points],
]
const bring = (item: { id: number }, cells: string[][]) =>
  importGrades(asTeacher(), g.course, { head: ['email', 'x'], rows: cells, numbers: [2, 3] }, ['email', `item-${item.id}`], true)

/** Often enough that they meet in the middle. A deadlock ends one of them with an error. */
async function together(...work: (() => Promise<unknown>)[]) {
  for (let round = 0; round < 12; round++) await Promise.all(work.map((one) => one()))
}

test('two imports with the students in another order', async () => {
  const item = await g.item()
  await together(
    () => bring(item, rows('50')),
    () => bring(item, rows('60').reverse()),
  )
  expect([50, 60]).toContain((await g.grade(item))?.points)
  expect((await g.grade(item, classmate))?.points).toBe((await g.grade(item))?.points)
})

test('marking work during an import and in the gradebook', async () => {
  const { activity, item } = await g.graded('assignment')
  await g.make.submission({ activity_id: activity.id, user_id: g.student.id, status: 'submitted' })
  let points = 0
  await together(
    () => bring(item, rows('50')),
    () => g.mark(item, points++ % 40, { source: 'gradebook' }),
  )
  expect((await g.db.selectFrom('submissions').select('status').executeTakeFirst())?.status).toBe('marked')
})

test('a new maximum of a quiz during an import', async () => {
  const { item } = await g.graded('quiz')
  for (const { id } of [g.student, classmate]) quizScores.set(id, 40)
  await g.automatic(item, 40)
  let max = 100
  await together(
    () => gradebook.updateItem(asTeacher(), item, { max_points: ++max }),
    () => bring(item, rows('60')),
  )
  expect([(await g.grade(item))?.points, (await g.grade(item, classmate))?.points]).toEqual([60, 60])
})

test('hiding and locking a category while somebody marks in it', async () => {
  const category = await gradebook.saveCategory(asTeacher(), g.course.id, { name: 'Tests' })
  const item = await gradebook.addManualItem(asTeacher(), g.course.id, { title: 'Oral', category_id: category.id })
  let points = 0
  await together(
    () => gradebook.saveCategory(asTeacher(), g.course.id, { is_visible: points % 2 === 0 }, category),
    () => g.mark(item, points++),
    () => gradebook.saveCategory(asTeacher(), g.course.id, { name: `Tests ${points}` }, category),
  )
  expect((await g.grade(item))?.points).toBe(11)
})

test('a mark typed while zeros are filled in is kept', async () => {
  for (let round = 0; round < 8; round++) {
    const item = await g.item()
    await gradebook.flag(asTeacher(), item, g.student.id, { excluded: true })
    await Promise.all([gradebook.fillZeros(asTeacher(), item, g.course), g.mark(item, 60)])
    expect([(await g.grade(item))?.points, (await g.grade(item, classmate))?.points]).toEqual([60, 0])
  }
})
