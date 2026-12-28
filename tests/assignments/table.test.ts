import { strFromU8, unzipSync } from 'fflate'
import { beforeEach, describe, expect, test } from 'vitest'
import { onDisk } from '../../server/core/files.ts'
import { type Class, day, from, makeClass, queries, refused, typed, type User, wrong } from './class.ts'

let c: Class
beforeEach(async () => {
  c = await makeClass()
})

const names = (list: { rows: { name: string }[] }) => list.rows.map((row) => row.name)
const rowOf = async (user: User, by = c.teacher) => {
  const row = (await c.list(by, { perPage: null })).rows.find((one) => one.key === String(user.id))
  if (!row) throw new Error(`${user.name} is not in the list.`)
  return row
}
/** Marks typed into the list, as somebody who has just read it. */
const type = async (values: [User, { points?: string; feedback?: string; print?: string }][], by = c.teacher) => {
  const entries = await Promise.all(
    values.map(async ([user, given]) => {
      const row = await rowOf(user, by)
      return [row.key, { points: row.points === null ? '' : String(row.points), feedback: row.feedback, print: row.print, ...given }]
    }),
  )
  return c.t.as(by).assignments.saveQuick({ ...c.scope, typed: Object.fromEntries(entries) })
}
const get = (what: string, by = c.teacher) => c.t.http(by).get(`/activities/${c.activityId}/submissions/${what}`)

describe('the list', () => {
  test('has the state of every student, and filters', async () => {
    const { ada, ben, make, course, teacher } = c
    const [cleo, dana, emil] = [await make.student(course, { name: 'Cleo' }), await make.student(course, { name: 'Dana' }), await make.student(course, { name: 'Emil' })]
    await c.sent(ada)
    await c.save(ben, 'draft')
    await c.mark(await c.sent(cleo), 55, 'Fine')
    await c.giveBack(await c.sent(dana))
    await c.extend(emil, from(30 * day))

    const list = await c.list(teacher)
    expect(list.rows.map((row) => [row.name, row.status])).toEqual([
      ['Ada First', 'to_mark'],
      ['Ben Second', 'draft'],
      ['Cleo', 'marked'],
      ['Dana', 'returned'],
      ['Emil', 'not_submitted'],
    ])
    expect(list).toMatchObject({ students: 5, toMark: 1, hasSent: true, next: String(ada.id), waiting: 1 })
    const only = async (show: 'to_mark' | 'submitted' | 'not_submitted' | 'extended' | 'returned' | 'marked' | 'draft') => names(await c.list(teacher, { show }))
    expect(await only('to_mark')).toEqual(['Ada First'])
    expect(await only('submitted')).toEqual(['Ada First', 'Cleo', 'Dana'])
    expect(await only('not_submitted')).toEqual(['Ben Second', 'Emil'])
    expect(await only('extended')).toEqual(['Emil'])
    expect(await only('returned')).toEqual(['Dana'])
    expect(await only('marked')).toEqual(['Cleo'])
    expect(await only('draft')).toEqual(['Ben Second'])
  })

  test('sorts, picks initials and has pages', async () => {
    const { ada, ben, make, course, teacher } = c
    await make.student(course, { name: 'Änne Zorn' })
    await c.mark(await c.sent(ada, { submitted_at: from(-day) }), 10)
    await c.mark(await c.sent(ben), 90)
    expect(names(await c.list(teacher, { sort: 'grade', dir: 'desc' }))).toEqual(['Ben Second', 'Ada First', 'Änne Zorn'])
    expect(names(await c.list(teacher, { sort: 'received' }))).toEqual(['Änne Zorn', 'Ada First', 'Ben Second'])
    expect(names(await c.list(teacher, { first: 'A' }))).toEqual(['Ada First', 'Änne Zorn'])
    expect(names(await c.list(teacher, { first: 'A', last: 'Z' }))).toEqual(['Änne Zorn'])

    for (let number = 0; number < 9; number++) await make.student(course)
    const first = await c.list(teacher)
    expect([first.rows.length, first.total, first.perPage]).toEqual([10, 12, 10])
    expect((await c.list(teacher, { page: 99 })).page).toBe(2)
    expect((await c.list(teacher, { perPage: null })).rows).toHaveLength(12)
    // Nonsense in the address gives the normal list.
    expect((await c.list(teacher, { sort: 'password' as 'name', perPage: 7 as 10, show: 'x' as 'all' })).rows).toHaveLength(10)
  })

  test('costs the same for many students', async () => {
    const { ada, teacher, make, course } = c
    await c.sent(ada)
    const count = () => queries(() => c.list(teacher, { perPage: 100 }))
    await count()
    const few = await count()
    for (let number = 0; number < 12; number++) await c.sent(await make.student(course))
    expect(await count()).toBeLessThanOrEqual(few)
  })

  test('has plain first words, files and the number of comments', async () => {
    const { ada, teacher, t } = c
    await c.handIn(ada, '**Bold** <script>alert(1)</script> & more', [await c.upload(ada, 'essay.txt')])
    await t.as(ada).assignments.comment({ submissionId: (await c.work(ada)).id, body: 'Hello' })
    const row = await rowOf(ada, teacher)
    expect(row).toMatchObject({ comments: 1, files: [{ name: 'essay.txt' }] })
    expect(row.text).toMatch(/^Bold/)
    expect(row.text).toContain('& more')
  })
})

describe('actions on ticked students', () => {
  test('lock, give more time, and go back to a draft', async () => {
    const { ada, ben, teacher, t, scope } = c
    await c.set({ completion_rule: 'submitted' })
    await c.handIn(ada, 'text')
    expect(await c.apply(teacher, [ada.id, ben.id], { do: 'lock' })).toEqual({ done: 2, count: 2 })
    expect((await c.list(teacher)).rows.map((row) => row.isLocked)).toEqual([true, true])

    const extend = (until: string | null) => t.as(teacher).assignments.extend({ ...scope, keys: [String(ada.id), String(ben.id)], until })
    expect(await wrong(extend(typed(from(day))))).toEqual({ until: 'Choose a time after the normal deadline.' })
    expect(await extend(typed(from(20 * day)))).toEqual({ isSet: true })
    expect((await rowOf(ben)).extendedUntil).toEqual(from(20 * day))
    expect(await extend(null)).toEqual({ isSet: false })
    expect((await rowOf(ben)).extendedUntil).toBeNull()

    expect(await c.apply(teacher, [ada.id, ben.id], { do: 'draft' })).toEqual({ done: 1, count: 2 })
    expect(await c.work(ada)).toMatchObject({ status: 'draft', submitted_at: null, body: 'text' })
    expect(await c.done()).toEqual([])
    expect(await wrong(c.apply(teacher, [], { do: 'lock' }))).toEqual({ bulk: 'Select at least one student.' })
    expect(await wrong(c.apply(teacher, null, { do: 'draft' }))).not.toEqual({})
  })

  test('lock everybody', async () => {
    const { ada, ben, teacher, make, course } = c
    await make.groupOf(course, [ben])
    expect(await c.apply(teacher, null, { do: 'lock' })).toEqual({ done: 2, count: 2 })
    expect((await c.work(ada)).locked).toBe(true)
    await c.apply(teacher, null, { do: 'unlock' })
    expect((await c.works()).every((work) => !work.locked)).toBe(true)
  })
})

describe('quick grading', () => {
  test('saves what was changed and nothing else', async () => {
    const { ada, ben, teacher } = c
    await c.mark(await c.sent(ada), 50, 'Old')
    await c.sent(ben)
    const before = await c.grade(ada)
    expect(
      await type([
        [ada, {}],
        [ben, { points: '61.5', feedback: 'Nice' }],
      ]),
    ).toEqual({ saved: 1, errors: {} })
    expect(await c.grade(ada)).toEqual(before)
    expect(await c.grade(ben)).toMatchObject({ points: 61.5, feedback: 'Nice', graded_by: teacher.id })
    await type([[ben, { points: '' }]])
    expect(await c.grade(ben)).toMatchObject({ points: null, feedback: 'Nice' })
  })

  test('says what is wrong with each row and saves the others', async () => {
    const { ada, ben, make, course } = c
    const cleo = await make.student(course, { name: 'Cleo' })
    const { saved, errors } = await type([
      [ada, { points: '101' }],
      [ben, { points: 'ten' }],
      [cleo, { points: '10' }],
    ])
    expect(saved).toBe(1)
    expect(errors[ada.id]).toContain('100')
    expect(errors[ben.id]).toBe('Enter a number with up to 2 decimals.')
    expect(await c.grade(ada)).toBeUndefined()
  })

  test('never overwrites what a colleague saved meanwhile', async () => {
    const { ada } = c
    const sent = await c.sent(ada)
    const { print } = await rowOf(ada)
    await c.mark(sent, 70, 'Colleague')
    expect((await type([[ada, { points: '20', print }]])).errors).toEqual({ [ada.id]: 'Somebody else changed this grade meanwhile. Check it and try again.' })
    expect((await c.grade(ada))?.points).toBe(70)
  })

  test('is off where a rubric gives the mark', async () => {
    const { activityId, make, teacher, ada } = c
    await c.setAssignment({ grading_method: 'rubric', offline_worksheet: true })
    await make.gradingForm({ activity_id: activityId })
    expect((await c.list(teacher)).quickOff).toBe(true)
    await refused(type([[ada, { points: '5' }]]), 403)
    const upload = await c.upload(teacher, 'grades.csv', 'x')
    await refused(c.t.as(teacher).assignments.importWorksheet({ ...c.scope, upload }), 404)
  })
})

describe('the worksheet', () => {
  beforeEach(() => c.setAssignment({ offline_worksheet: true }))
  const bring = async (content: string, by = c.teacher) => c.t.as(by).assignments.importWorksheet({ ...c.scope, upload: await c.upload(by, 'grades.csv', content) })

  test('goes out, is filled in and comes back', async () => {
    const { ada, ben, make, course } = c
    const eve = await make.student(course, { name: '=SUM(A1)' })
    await c.mark(await c.sent(ada), 50, 'Old')
    await c.sent(ben)
    const answer = await get('worksheet')
    expect(answer.headers['content-type']).toContain('text/csv')
    expect(await c.events('worksheet.downloaded')).toHaveLength(1)
    const sheet = answer.body
    expect(sheet).toContain("'=SUM(A1)")
    expect(await bring(sheet)).toEqual({ saved: 0, errors: [], more: 0 })

    const filled = (points: number) => sheet.replace(/(Ben Second.*,100),,,/, `$1,${points},"Good, really",`)
    expect(await bring(filled(77).replaceAll('\n', '\r\n'))).toEqual({ saved: 1, errors: [], more: 0 })
    expect(await c.grade(ben)).toMatchObject({ points: 77, feedback: 'Good, really' })
    expect(await c.grade(eve)).toBeUndefined()

    // The same file again says 77, which it is. Another number is refused, because the check is an old one.
    expect((await bring(filled(77))).saved).toBe(0)
    const { saved, errors } = await bring(filled(78))
    expect([saved, errors]).toEqual([0, ['Ben Second: Somebody else changed this grade meanwhile. Check it and try again.']])
  })

  test('has those who left when the list shows them', async () => {
    const { ada, db } = c
    await db
      .updateTable('enrolments')
      .set({ ends_at: from(-day) })
      .where('user_id', '=', ada.id)
      .execute()
    expect((await get('worksheet')).body).not.toContain('Ada First')
    expect((await get('worksheet?left=1')).body).toContain('Ada First')
  })

  test('takes only a word of a scale, also while the mark is held back', async () => {
    const { ada, make, course, teacher } = c
    const scale = await make.scale({ course_id: course.id, words: ['Poor', 'Fair', 'Good'] })
    await c.setItem({ type: 'scale', scale_id: scale.id, max_points: 3, min_points: 1 })
    await c.setAssignment({ blind: true })
    await c.sent(ada)
    const [, row = ''] = (await get('worksheet')).body.split('\n')
    const key = row.split(',')[0]
    const sheet = (await get('worksheet')).body.replace(/(,3),,,/, '$1,1.5,,')
    expect(await bring(sheet)).toEqual({ saved: 0, errors: [`Participant ${key}: Choose a word from the scale.`], more: 0 })
    await c.t.as(teacher).assignments.revealNames({ activityId: c.activityId })
  })

  test('takes no other file, and nobody from outside the list', async () => {
    expect(await wrong(bring('a,b\n1,2'))).toHaveProperty('worksheet')
    const stranger = 'Identifier,Grade,Feedback comments,Check (do not change)\n999,5,,x\n'
    expect(await bring(stranger)).toEqual({ saved: 0, errors: ['999: This student is not in your list.'], more: 0 })
    await c.setAssignment({ offline_worksheet: false })
    expect((await get('worksheet')).statusCode).toBe(404)
    await refused(bring(stranger), 404)
  })
})

describe('the download', () => {
  const read = async (what: string) => {
    const answer = await get(what)
    expect(answer.statusCode).toBe(200)
    return Object.fromEntries(Object.entries(unzipSync(answer.rawPayload)).map(([name, bytes]) => [name, strFromU8(bytes)]))
  }

  test('has a folder for each student with sent work', async () => {
    const { ada, ben, make, course, db } = c
    await c.handIn(ada, 'My text', [await c.upload(ada, 'essay.txt', 'one'), await c.upload(ada, 'lost.txt', 'two')])
    await c.save(ben, 'Secret draft')
    const cleo = await make.student(course, { name: 'Cleo' })
    await c.sent(cleo, { body: 'Cleo wrote' })
    const [, lost] = await c.filesOf((await c.work(ada)).id)
    await import('node:fs/promises').then((fs) => fs.rm(onDisk(lost?.path ?? '')))
    const all = await read('download')
    expect(all).toEqual({
      [`ada-first-${ada.id}/online-text.md`]: 'My text',
      [`ada-first-${ada.id}/1-essay.txt`]: 'one',
      [`ada-first-${ada.id}/2-lost.txt-MISSING.txt`]: 'The file "lost.txt" is no longer on the server.',
      [`cleo-${cleo.id}/online-text.md`]: 'Cleo wrote',
    })
    expect(Object.keys(await read(`download?only=${cleo.id}`))).toEqual([`cleo-${cleo.id}/online-text.md`])
    expect((await get(`download?only=${ben.id}`)).statusCode).toBe(404)
    expect(await c.events('submissions.downloaded')).toHaveLength(2)

    // Who has left comes along only when somebody asks for it.
    await db
      .updateTable('enrolments')
      .set({ ends_at: from(-day) })
      .where('user_id', '=', cleo.id)
      .execute()
    expect(Object.keys(await read('download'))).toHaveLength(3)
    expect(Object.keys(await read('download?left=1'))).toHaveLength(4)
    expect(names(await c.list(c.teacher))).not.toContain('Cleo')
    expect(names(await c.list(c.teacher, { left: true }))).toContain('Cleo')
  })

  test('of feedback has the grades and the files of staff', async () => {
    const { ada, ben, teacher } = c
    await c.setAssignment({ feedback_files: true })
    await c.mark(await c.sent(ada, { body: 'Student text' }), 66, 'Well done', teacher, { uploads: [await c.upload(teacher, 'notes.txt', 'see here')] })
    await c.save(ben, 'Secret draft')
    const all = await read('download?feedback=1')
    expect(Object.keys(all).sort()).toEqual([`ada-first-${ada.id}/1-notes.txt`, 'grades.csv'])
    expect(all['grades.csv']).toContain('66')
    expect(all['grades.csv']).toContain('Well done')
    expect(JSON.stringify(all)).not.toMatch(/Secret|Student text/)
  })
})
