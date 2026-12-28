import { beforeEach, expect, test } from 'vitest'
import { gradesTable, guessColumns, importGrades, readGradeFile } from '../../server/core/grade-files.ts'
import * as gradebook from '../../server/core/gradebook.ts'
import { type Grades, makeGrades } from './scene.ts'

let g: Grades
let exam: gradebook.Item
beforeEach(async () => {
  g = await makeGrades()
  await g.db.updateTable('users').set({ name: 'Amina Student', email: 'amina@example.test' }).where('id', '=', g.student.id).execute()
  exam = await g.item({ title: 'Paper exam', weight: 40 })
})
const asTeacher = () => g.as(g.teacher)
const read = (text: string) => readGradeFile(new TextEncoder().encode(text))
/** As the page does it: read the file, guess the columns, save. */
async function upload(text: string, { map, replace, by = g.teacher }: { map?: (guessed: string[]) => string[]; replace?: boolean; by?: Grades['teacher'] } = {}) {
  const file = read(text)
  const guessed = guessColumns(file.head, await gradebook.items(asTeacher(), [g.course.id]))
  return importGrades(g.as(by), g.course, file, map?.(guessed) ?? guessed, replace)
}
const problem = (text: string | RegExp) => ({ cause: expect.objectContaining({ fields: { file: expect.stringMatching(text) } }) })

test('the table has names, emails, marks and totals of active students', async () => {
  await g.item({ title: 'Oral test', weight: 60 })
  await g.make.student(g.course, { name: 'Zed', email: 'zed@example.test' })
  const left = await g.make.user()
  await g.make.enrolment({ user_id: left.id, course_id: g.course.id, ended_at: new Date() })
  await g.mark(exam, 72.5, { feedback: 'Well done' })

  expect(await gradesTable(asTeacher(), g.course)).toEqual({
    head: ['Name', 'Email', 'Paper exam (100)', 'Oral test (100)', 'Total %', 'Share marked %'],
    rows: [
      ['Amina Student', 'amina@example.test', '72.50', '', '72.50', '40.00'],
      ['Zed', 'zed@example.test', '', '', '', '0.00'],
    ],
  })
  const chosen = await gradesTable(asTeacher(), g.course, { itemIds: [exam.id], display: 'letter_percent', decimals: 0, feedback: true })
  expect(chosen.head).toEqual(['Name', 'Email', 'Paper exam (100)', 'Paper exam feedback', 'Total %', 'Share marked %'])
  // The total stays that of the whole course.
  expect(chosen.rows[0]).toEqual(['Amina Student', 'amina@example.test', 'C- (73%)', 'Well done', '72.50', '40.00'])
})

test('an exported file comes back in, and locked grades stay', async () => {
  const locked = await g.item({ title: 'Oral test', locked: true })
  await g.make.student(g.course, { email: 'ben@example.test' })
  const text = '\ufeffName,Email,Paper exam (100),Paper exam feedback,Oral test (100)\nAmina Student,AMINA@example.test,"72,5",Good,50\nBen Student,ben@example.test,,,\n'
  expect(guessColumns(read(text).head, await gradebook.items(asTeacher(), [g.course.id]))).toEqual(['', 'email', `item-${exam.id}`, `feedback-${exam.id}`, `item-${locked.id}`])
  expect(await upload(text)).toEqual({ saved: 1, locked: 1, overridden: 0 })
  expect(await g.grade(exam)).toMatchObject({ points: 72.5, feedback: 'Good', graded_by: g.teacher.id })
  expect(await g.grade(locked)).toBeUndefined()
})

test('an import makes new items, and asks before it replaces a typed grade', async () => {
  const { item: quiz } = await g.graded('quiz', { title: 'Week one quiz' })
  await g.make.student(g.course, { email: 'ben@example.test' })
  await g.mark(quiz, 90, { source: 'gradebook' })
  const map = ([email = '', first = '']: string[]) => [email, first, 'new']
  const head = 'email,Week one quiz,Oral test (20)\n'
  const oral = async () => (await gradebook.items(asTeacher(), [g.course.id])).filter((item) => item.title === 'Oral test')

  // A problem in a later row takes the new item back as well.
  await expect(upload(`${head}amina@example.test,60,15\nben@example.test,,21\n`, { map })).rejects.toMatchObject(problem(/^Row 3: "21" is not a grade for Oral test\.$/))
  expect(await oral()).toEqual([])

  expect(await upload(`${head}amina@example.test,60,15\n`, { map })).toEqual({ saved: 1, locked: 0, overridden: 1 })
  const [made] = await oral()
  expect([made?.max_points, (await g.grade(made as gradebook.Item))?.points, (await g.grade(quiz))?.points]).toEqual([20, 15, 90])

  expect(await upload(`${head}amina@example.test,60,15\n`, { replace: true })).toEqual({ saved: 1, locked: 0, overridden: 0 })
  expect((await g.grade(quiz))?.points).toBe(60)
})

test('an import with a problem changes nothing', async () => {
  await g.make.student(g.course, { email: 'ben@example.test' })
  const text = 'email;Paper exam\namina@example.test;50\nstranger@example.test;60\nben@example.test;101\namina@example.test;50\n'
  await expect(upload(text)).rejects.toMatchObject(
    problem(
      'Row 3: no active student of this course has the email address "stranger@example.test".\nRow 4: "101" is not a grade for Paper exam.\nRow 5: this student is in the file twice.',
    ),
  )
  expect(await g.db.selectFrom('grades').select('id').execute()).toEqual([])
  await expect(upload(text, { map: () => ['email', ''] })).rejects.toMatchObject(problem(/^Choose the column/))
  await expect(upload('email,a,b\namina@example.test,1,2', { map: () => ['email', `item-${exam.id}`, `item-${exam.id}`] })).rejects.toMatchObject(problem(/^Two columns/))
  expect(() => read('only one line')).toThrow(expect.objectContaining(problem(/^The file needs column names/)))
  expect(() => read(`email\n${'a@example.test\n'.repeat(1001)}`)).toThrow(expect.objectContaining(problem(/^Import at most 1000 rows/)))
})

test('a column of another course is a 404, and nobody imports their own grades', async () => {
  const foreign = await g.make.gradeItem()
  const text = 'email,Paper exam\namina@example.test,50\n'
  await expect(upload(text, { map: () => ['email', `item-${foreign.id}`] })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(upload(text, { by: g.student })).rejects.toMatchObject(problem(/you cannot mark your own work/))
})

test('words of a scale and their places are grades, and a formula comes back as the text it was', async () => {
  const scale = await g.make.scale({ words: ['Not yet', 'Good'] })
  const item = await gradebook.addManualItem(asTeacher(), g.course.id, { title: 'Essay', type: 'scale', scale_id: scale.id })
  expect(await upload(`email,Essay,Essay feedback\namina@example.test,good,"'=1+1"\n`)).toEqual({ saved: 1, locked: 0, overridden: 0 })
  expect(await g.grade(item)).toMatchObject({ points: 2, feedback: '=1+1' })
  expect(await upload('email,Essay\namina@example.test,1\n')).toMatchObject({ saved: 1 })
  expect(await g.grade(item)).toMatchObject({ points: 1 })
  for (const place of ['0', '3', '1.5'])
    await expect(upload(`email,Essay\namina@example.test,${place}\n`)).rejects.toMatchObject(problem(`Row 2: "${place}" is not a grade for Essay.`))
})

test('marks below zero come in where the item has them, and a problem names the row of the spreadsheet', async () => {
  const item = await gradebook.addManualItem(asTeacher(), g.course.id, { title: 'Penalty', min_points: -10, max_points: 10 })
  expect(await upload('email,Penalty\namina@example.test,"-2,5"\n')).toMatchObject({ saved: 1 })
  expect(await g.grade(item)).toMatchObject({ points: -2.5 })
  await expect(upload('email,Penalty\n\n,\namina@example.test,-11\n')).rejects.toMatchObject(problem('Row 4: "-11" is not a grade for Penalty.'))
  await expect(upload('email,Paper exam\namina@example.test,-1\n')).rejects.toMatchObject(problem('Row 2: "-1" is not a grade for Paper exam.'))
})
