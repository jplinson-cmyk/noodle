import { beforeEach, expect, test } from 'vitest'
import { readCsv } from '../../server/core/csv.ts'
import { all } from '../../server/core/module.ts'
import { ownData } from '../../server/modules/gradebook/own-data.ts'
import { type Class, makeClass, wrong } from './class.ts'

let c: Class
let exam: { id: number }
let courseId: number
beforeEach(async () => {
  c = await makeClass()
  courseId = c.courseId
  exam = await c.item({ title: 'Paper exam' })
})
const api = () => c.as(c.teacher)
const download = (query = '') => c.t.http(c.teacher).get(`/courses/${courseId}/grades/export${query}`)
const points = async (title: string) =>
  (await c.t.db.selectFrom('grades').innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id').select('points').where('title', '=', title).execute()).map(
    (row) => row.points,
  )

/** As the page does it: send the file, look at the guessed columns, save. */
async function open(text: string) {
  const file = await c.t.http(c.teacher).upload('grades.csv', text)
  const read = await api().readImport({ courseId, file })
  return { ...read, save: (map = read.map, replace = false) => api().saveImport({ courseId, file, map, replace }) }
}

test('the file has the names, emails, marks and totals of active students', async () => {
  await c.item({ title: 'Oral, test "one"' })
  await c.mark(exam, 72.5)
  const answer = await download()
  expect(answer.headers).toMatchObject({ 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'private, no-store' })
  expect(answer.headers['content-disposition']).toContain('ast-101-grades.csv')
  expect(answer.body.startsWith('\ufeff')).toBe(true)
  expect(answer.body.slice(1)).toBe(
    [
      'Name,Email,"Paper exam (100)","Oral, test ""one"" (100)","Total %","Share marked %"',
      '"Amina Zeller",amina@example.test,72.50,,72.50,50.00',
      '"Ben Adams",ben@example.test,,,,0.00',
      '',
    ].join('\n'),
  )
  expect(await c.t.db.selectFrom('audit_events').select(['course_id', 'user_id']).where('name', '=', 'grades.downloaded').execute()).toEqual([
    { course_id: courseId, user_id: c.teacher.id },
  ])
})

test('cells cannot run as formulas', async () => {
  await c.item({ title: '@SUM(A1)' })
  for (const name of ['=HYPERLINK("http://x")', '+1', '-1', ' =1+1']) await c.t.make.student(c.course, { name })
  const { rows } = readCsv((await download()).body)
  expect(rows[0]?.[3]).toBe("'@SUM(A1) (100)")
  expect(rows.slice(1).map((row) => row[0])).toEqual(expect.arrayContaining(['\'=HYPERLINK("http://x")', "'+1", "'-1"]))
  expect(rows.slice(1).every((row) => !/^\s*[=+@-]/.test(row[0] ?? ''))).toBe(true)
})

test('the choices reach the file', async () => {
  await c.item({ title: 'Oral test' })
  await c.mark(exam, 91, c.amina, { feedback: 'Well done' })
  const { body } = await download(`?items=${exam.id}&display=letter&feedback=1&separator=semicolon`)
  expect(body).toContain('amina@example.test;A-;"Well done";')
  expect(body).not.toContain('Oral test')
  const tabs = await download(`?items=${exam.id}&items=999999&decimals=0&separator=tab`)
  expect([tabs.headers['content-type'], tabs.headers['content-disposition']]).toEqual(['text/plain; charset=utf-8', expect.stringContaining('ast-101-grades.txt')])
  expect(tabs.body).toContain('amina@example.test\t91\t')
  for (const wrongly of ['display=nonsense', 'decimals=9', 'separator=pipe', 'group=x', 'items=x']) expect((await download(`?${wrongly}`)).statusCode, wrongly).toBe(400)
  expect((await download('?group=999999')).statusCode).toBe(404)
  expect(await api().exportItems({ courseId })).toMatchObject([{ title: 'Paper exam' }, { title: 'Oral test' }])
})

test('an exported file comes back in, and locked grades stay', async () => {
  const locked = await c.item({ title: 'Oral test', locked: true })
  const text = '\ufeffName,Email,Paper exam (100),Paper exam feedback,Oral test (100)\nAmina Zeller,AMINA@example.test,"72,5",Good,50\nBen Adams,ben@example.test,,,\n'
  const file = await open(text)
  expect(file).toMatchObject({
    count: 2,
    map: ['', 'email', `item-${exam.id}`, `feedback-${exam.id}`, `item-${locked.id}`],
    preview: [['Amina Zeller', 'AMINA@example.test', '72,5', 'Good', '50'], expect.anything()],
  })
  expect(file.items.map((item) => item.title)).toEqual(['Paper exam', 'Oral test'])
  expect(await file.save()).toEqual({ saved: 1, locked: 1, overridden: 0 })
  expect(await c.grade(exam)).toMatchObject({ points: 72.5, feedback: 'Good', graded_by: c.teacher.id })
  expect(await points('Oral test')).toEqual([])
})

test('an import makes new items, and asks before it replaces a typed grade', async () => {
  const { item: quiz } = await c.graded('quiz', { title: 'Week one quiz' })
  await c.mark(quiz, 90)
  const head = 'email,Week one quiz,Oral test (20)\n'
  const map = ['email', `item-${quiz.id}`, 'new']
  // A mistake in a later row takes the new item back as well.
  const broken = await open(`${head}amina@example.test,60,15\nben@example.test,,21\n`)
  expect(await wrong(broken.save(map))).toEqual({ file: expect.stringContaining('Row 3') })
  expect(await c.t.db.selectFrom('grade_items').select('id').where('title', '=', 'Oral test').execute()).toEqual([])

  const file = await open(`${head}amina@example.test,60,15\n`)
  expect(await file.save(map)).toEqual({ saved: 1, locked: 0, overridden: 1 })
  expect([await points('Oral test'), (await c.grade(quiz))?.points]).toEqual([[15], 90])
  expect(await file.save(['email', map[1] as string, ''], true)).toEqual({ saved: 1, locked: 0, overridden: 0 })
  expect(await c.grade(quiz)).toMatchObject({ points: 60 })
})

test('a file with a mistake changes nothing', async () => {
  const file = await open('email;Paper exam\namina@example.test;50\nstranger@example.test;60\nben@example.test;101\n')
  const { file: message } = await wrong(file.save())
  expect(message).toContain('stranger@example.test')
  expect(message).toContain('Row 4')
  expect(await points('Paper exam')).toEqual([])
  expect(await wrong(file.save(['email', '']))).toHaveProperty('file')
  expect(await wrong(open('only one line'))).toHaveProperty('file')
  await expect(
    c.t
      .http(c.teacher)
      .upload('grades.exe', 'MZ')
      .then((file) => api().readImport({ courseId, file })),
  ).rejects.toThrow()
  // Nobody opens the upload of somebody else.
  const theirs = await c.t.http(await c.t.make.teacher(c.course)).upload('grades.csv', 'email,Paper exam\namina@example.test,1\n')
  await expect(api().readImport({ courseId, file: theirs })).rejects.toThrow()
})

test('own data has the marks this person may see now', async () => {
  const draft = await c.item({ title: 'Draft marks' })
  await c.mark(exam, 72.5, c.amina, { feedback: 'Good' })
  await c.mark(draft, 10)
  await c.mark(exam, 5, c.ben)
  await api().release({ courseId, key: `item-${draft.id}`, on: false })
  expect((await ownData(c.t.ctx, c.amina.id)).marks).toEqual([{ course: c.course.title, item: 'Paper exam', points: 72.5, feedback: 'Good' }])
})

test('a course is emptied of its grades, or of the items made by hand', async () => {
  const homework = await c.part('Homework')
  await c.part('Inner', { parent_id: homework.id })
  const { item: quiz } = await c.graded('quiz')
  await api().moveTo({ courseId, keys: [`item-${quiz.id}`], moveTo: homework.id })
  const other = await c.t.make.grade({ points: 5 })
  await c.mark(exam, 50)
  await c.mark(quiz, 60)
  const reset = async (key: string) => {
    const one = all('resets').find((one) => one.key === key)
    if (!one) throw new Error(key)
    await one.run(await c.t.ctxOf(c.teacher), await c.t.db.selectFrom('courses').selectAll().where('id', '=', courseId).executeTakeFirstOrThrow())
  }
  await reset('grade_items')
  expect((await api().setup({ courseId })).rows.map((row) => row.key)).toEqual([`item-${quiz.id}`, 'total-0'])
  expect(await c.grade(quiz)).toMatchObject({ points: 60 })
  await reset('grades')
  expect(await c.t.db.selectFrom('grades').select('id').execute()).toEqual([{ id: other.id }])
})
