import { beforeEach, describe, expect, test } from 'vitest'
import { deviation, kurtosis, mean, median, questionFigures, reliability, skewness } from '../../server/modules/quizzes/statistics.ts'
import { attemptFilter } from '../../shared/quizzes.ts'
import { makeScene, right } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})
const named = (name: string) => s.t.make.student(s.course, { name })
const staff = () => s.t.as(s.teacher).quizzes
const usual = { ...attemptFilter.parse({}), size: 30 }
const grades = ({ id }: { id: number }, filter: object = {}, person = s.teacher) => s.t.as(person).quizzes.grades({ activityId: id, ...usual, ...filter })
const names = (list: { rows: { person: { name: string } }[] }) => list.rows.map((row) => row.person.name)

describe('grades', () => {
  test('lists every attempt with a mark for each question, and the averages', async () => {
    const quiz = await s.quiz({}, {}, ['description', 'single_choice', 'multiple_choice', 'short_answer', 'numeric', 'essay'])
    const waiting = await s.finished(quiz)
    await s.finished(quiz, await named('Grace Hopper'), {})
    await s.finished(quiz, await named('Alan Turing'), { single_choice: right.single_choice })
    const list = await grades(quiz)
    const essay = await s.answer(waiting, 'essay')
    expect(list.rows.map((row) => [row.person.name, row.attempt?.state, row.attempt?.waits, row.attempt?.grade, row.marks.map((mark) => mark?.points)])).toEqual([
      ['Ada Lovelace', 'finished', true, null, [1, 1, 1, 1, null]],
      ['Alan Turing', 'finished', false, 20, [1, 0, 0, 0, 0]],
      ['Grace Hopper', 'finished', false, 0, [0, 0, 0, 0, 0]],
    ])
    expect(list.rows[0]?.marks[4]).toEqual({ id: essay.id, points: null, state: 'needs_marking' })
    expect(list.average).toEqual({ count: 2, grade: 10, questions: [0.5, 0, 0, 0, 0], ranges: [1, 0, 1, 0, 0, 0, 0, 0, 0, 0] })
    expect((await staff().frame({ activityId: quiz.id })).questions.map((one) => one.number)).toEqual([1, 2, 3, 4, 5])
  })

  test('can be filtered by person, state and name', async () => {
    const quiz = await s.quiz({ time_limit_minutes: 10, time_expiry_action: 'abandon' })
    await named('Never Came')
    await s.start(quiz, await named('Left Early'))
    await s.t.at('2026-02-04 10:11')
    await s.t.jobs.run('submit-expired-quiz-attempts')
    await s.finished(quiz)
    await s.start(quiz, await named('Still Busy'))
    const former = await named('Élodie Gone')
    await s.finished(quiz, former)
    await s.t.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', former.id).execute()

    const list = async (filter: object) => names(await grades(quiz, filter))
    expect(await list({})).toEqual(['Ada Lovelace', 'Left Early', 'Still Busy'])
    // Where É comes depends on the language of the database.
    expect((await list({ who: 'all' })).toSorted()).toEqual(['Ada Lovelace', 'Left Early', 'Still Busy', 'Élodie Gone'])
    expect(await list({ who: 'without' })).toEqual(['Never Came'])
    expect(await list({ who: 'either' })).toEqual(['Ada Lovelace', 'Left Early', 'Never Came', 'Still Busy'])
    expect(await list({ state: 'finished' })).toEqual(['Ada Lovelace'])
    expect(await list({ state: 'in_progress' })).toEqual(['Still Busy'])
    expect(await list({ state: 'abandoned' })).toEqual(['Left Early'])
    expect(await list({ last: 'B' })).toEqual(['Still Busy'])
    expect(await list({ who: 'all', first: 'E' })).toEqual(['Élodie Gone'])
    await s.t.at('2026-02-04 10:22')
    expect(await list({ state: 'overdue' })).toEqual(['Still Busy'])
    expect((await grades(quiz, { size: 10, page: 7 })).page).toBe(1)
  })

  test('sorts by grade and by time, where no time comes first', async () => {
    const quiz = await s.quiz()
    await s.finished(quiz, await named('Best'))
    await s.finished(quiz, await named('Zed Less'), { single_choice: right.single_choice })
    await s.start(quiz, await named('Busy'))
    expect(names(await grades(quiz, { sort: 'grade' }))).toEqual(['Busy', 'Zed Less', 'Best'])
    expect(names(await grades(quiz, { sort: 'grade', dir: 'desc' }))).toEqual(['Best', 'Zed Less', 'Busy'])
    expect(names(await grades(quiz, { sort: 'completed' }))[0]).toBe('Busy')
    expect(names(await grades(quiz, { sort: 'completed', dir: 'desc' }))[2]).toBe('Busy')
  })

  test.each([
    ['highest', [2]],
    ['first', [1]],
    ['latest', [3]],
    ['average', [1, 2, 3, 4]],
  ])('can show only the attempt that counts: %s', async (grading_method, numbers) => {
    const quiz = await s.quiz({ max_attempts: null, grading_method })
    await s.finished(quiz, s.student, { single_choice: right.single_choice })
    await s.finished(quiz)
    await s.finished(quiz, s.student, {})
    await s.start(quiz)
    await named('Never Came')
    const list = await grades(quiz, { counted: true, who: 'either' })
    expect(list.rows.flatMap((row) => row.attempt?.number ?? [])).toEqual(numbers)
    expect(names(list)).toContain('Never Came')
  })

  test('downloads what the filter lists, with no formulas in it', async () => {
    const quiz = await s.quiz()
    await s.t.db.updateTable('users').set({ name: '=HYPERLINK("x")' }).where('id', '=', s.student.id).execute()
    await s.finished(quiz)
    await s.finished(quiz, await named('Zed'), {})
    const get = (words: string) => s.t.http(s.teacher).get(`/activities/${quiz.id}/reports/download?${words}`)
    const file = await get('report=grades&format=csv&state=finished')
    expect(file.headers['content-disposition']).toContain('week-one-grades.csv')
    expect(file.body).toContain(`"'=HYPERLINK(""x"")"`)
    expect(file.body).toContain(',100,1,1,1,1')
    expect((await get('report=grades&format=csv&last=Z')).body.trim().split('\n')).toHaveLength(2)
    expect((await get('report=responses&format=csv&parts=response,right')).body).toContain('"Response 1","Right answer 1"')
    expect((await get('report=statistics&format=xlsx')).statusCode).toBe(200)
    for (const wrong of ['report=grades&format=exe', 'report=grades&format=csv&sort=password', 'report=people&format=csv']) expect((await get(wrong)).statusCode).toBe(404)
    const events = await s.t.db.selectFrom('audit_events').select('name').where('name', 'like', '%downloaded').execute()
    expect(
      events
        .map((one) => one.name)
        .toSorted()
        .slice(-3),
    ).toEqual(['attempts.downloaded', 'attempts.downloaded', 'quiz_statistics.downloaded'])
  })

  test('a download has the same rounding as the page and the gradebook', async () => {
    const quiz = await s.quiz({ decimals_marks: 1 }, {}, [])
    await s.t.make.questionIn(quiz, 'essay', {}, { mark: 200 })
    const id = await s.finished(quiz)
    await staff().mark({ id, answerId: (await s.answer(id, 'essay')).id, points: '2.01', comment: '' })
    const lines = async (words: string, { id } = quiz) => (await s.t.http(s.teacher).get(`/activities/${id}/reports/download?format=csv&${words}`)).body.trim().split('\n')
    // 2.01 of 200 is 1.005%.
    expect(await s.gradeOf(quiz)).toBe(1.01)
    expect((await lines('report=grades'))[1]).toMatch(/,1\.01,2\s*$/)
    expect((await lines('report=statistics'))[1]).toContain(',1,1.01,')

    // What a question gives is not rounded, or half a mark would be a whole one.
    const small = await s.quiz({ decimals_marks: 0 }, {}, [])
    await s.t.make.questionIn(small, 'essay', {}, { mark: 0.5 })
    expect((await lines('report=grades', small))[0]).toContain('Q. 1 /0.5')
  })
})

describe('regrading', () => {
  const newKey = async (quiz: { id: number }, key: object, content?: object) => {
    const slot = await s.t.db.selectFrom('quiz_slots').select('question_id').where('activity_id', '=', quiz.id).orderBy('position').executeTakeFirstOrThrow()
    const { id: _, number, ...old } = await s.t.db.selectFrom('question_versions').selectAll().where('question_id', '=', slot.question_id).executeTakeFirstOrThrow()
    await s.t.make.questionVersion({ ...old, number: number + 1, answer_key: key, content: content ?? old.content })
  }

  test('uses the corrected key, says first what would change, and leaves the marks of a person', async () => {
    const quiz = await s.quiz({}, {}, ['single_choice', 'multiple_choice', 'short_answer', 'numeric', 'essay'])
    const id = await s.finished(quiz)
    const other = await s.finished(quiz, await named('Grace Hopper'))
    const mark = async (kind: string, points: string) => staff().mark({ id, answerId: (await s.answer(id, kind)).id, points, comment: '' })
    await mark('essay', '1')
    await mark('multiple_choice', '0.25')
    const open = await s.start(quiz, await named('Still Busy'))
    await newKey(quiz, { correct: ['a3'] })
    await s.t.db.updateTable('quiz_slots').set({ mark: 10 }).where('activity_id', '=', quiz.id).where('position', '=', 5).execute()

    const run = (save: boolean, attempts: number[] | null = null) => staff().regrade({ activityId: quiz.id, attempts, group: null, save })
    expect(await run(false, [id, open])).toEqual({ count: 1, rows: [{ name: 'Ada Lovelace', attempt: 1, question: '1', from: 1, to: 0 }] })
    expect((await s.answer(id, 'single_choice')).points).toBe(1)

    expect((await run(true, [id, open])).count).toBe(1)
    expect(await s.answer(id, 'single_choice')).toMatchObject({ points: 0, state: 'incorrect' })
    expect((await s.answer(id, 'multiple_choice')).points).toBe(0.25)
    // Marked by a person, so its maximum stays.
    expect((await s.answer(id, 'essay')).max_points).toBe(1)
    expect(await s.gradeOf(quiz)).toBe(65)
    expect((await s.attempt(open)).status).toBe('in_progress')
    expect((await s.answer(other, 'single_choice')).points).toBe(1)

    expect((await run(true)).count).toBe(1)
    expect((await run(true)).count).toBe(0)
    // Not marked by a person yet, so this one follows the quiz.
    expect((await s.answer(other, 'essay')).max_points).toBe(10)
  })

  test('skips a question that now offers other choices', async () => {
    const quiz = await s.quiz()
    const id = await s.finished(quiz)
    await newKey(quiz, { correct: ['b1'] }, { options: ['b1', 'b2'].map((choice) => ({ id: choice, text: choice })), shuffle: false })
    expect(await staff().regrade({ activityId: quiz.id, attempts: null, group: null, save: true })).toEqual({ count: 0, rows: [] })
    expect((await s.answer(id, 'single_choice')).points).toBe(1)
  })

  test('stays inside the chosen group', async () => {
    const quiz = await s.quiz({}, { group_mode: 'visible' })
    const mine = await s.finished(quiz)
    const grace = await named('Grace Hopper')
    const theirs = await s.finished(quiz, grace)
    const group = await s.t.make.groupOf(s.course, [grace])
    await newKey(quiz, { correct: ['a3'] })
    expect((await staff().regrade({ activityId: quiz.id, attempts: null, group: group.id, save: true })).count).toBe(1)
    expect([(await s.answer(mine, 'single_choice')).points, (await s.answer(theirs, 'single_choice')).points]).toEqual([1, 0])
    await expect(staff().regrade({ activityId: quiz.id, attempts: null, group: 99, save: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  test('at the same moment as a mark of a person loses neither', async () => {
    const quiz = await s.quiz({}, {}, ['single_choice', 'essay'])
    const id = await s.finished(quiz)
    const { id: answerId } = await s.answer(id, 'essay')
    await newKey(quiz, { correct: ['a3'] })
    await Promise.all([
      staff().regrade({ activityId: quiz.id, attempts: null, group: null, save: true }),
      s.t.as(s.teacher).quizzes.mark({ id, answerId, points: '0.5', comment: 'Seen' }),
    ])
    expect((await s.answers(id)).map((one) => [one.points, one.feedback])).toEqual([
      [0, null],
      [0.5, 'Seen'],
    ])
    expect(await s.gradeOf(quiz)).toBe(25)
  })
})

test('deleting attempts takes the grade and the completion along', async () => {
  const quiz = await s.quiz({ max_attempts: null }, { completion_rule: 'submitted' })
  const [best, worst] = [await s.finished(quiz), await s.finished(quiz, s.student, {})]
  const elsewhere = await s.finished(await s.quiz())
  expect(await s.gradeOf(quiz)).toBe(100)
  expect(await staff().deleteAttempts({ activityId: quiz.id, attempts: [best, elsewhere] })).toBe(1)
  expect((await s.attempt(elsewhere)).status).toBe('graded')
  expect([await s.gradeOf(quiz), await s.completions(quiz)]).toEqual([0, 1])
  await staff().deleteAttempts({ activityId: quiz.id, attempts: [worst] })
  expect([await s.gradeOf(quiz), await s.completions(quiz)]).toEqual([null, 0])
})

test('responses show what was answered, and the question and the key when asked for', async () => {
  const quiz = await s.quiz()
  await s.finished(quiz, s.student, { ...right, short_answer: { text: 'Rome' } })
  const cells = async (parts: ('text' | 'response' | 'right')[]) => (await staff().responses({ activityId: quiz.id, ...usual, parts })).rows[0]?.cells
  expect(await cells(['response'])).toEqual(['Mercury', 'Venus; Mars', 'Rome', '3.14'])
  expect((await cells(['text', 'right']))?.slice(4, 6)).toEqual(['What is the capital of France?', 'Paris'])
})

describe('manual grading', () => {
  test('goes through one question at a time, and refuses the whole page when one mark is wrong', async () => {
    const quiz = await s.quiz({}, {}, ['short_answer', 'essay'])
    const ids: number[] = []
    for (const person of [s.student, await named('Grace Hopper'), await named('Alan Turing')]) ids.push(await s.finished(quiz, person))
    expect(await staff().manual({ activityId: quiz.id, group: null })).toEqual([{ slot: 2, number: 2, name: 'Seasons', waiting: 3, marked: 0, total: 3 }])
    const page = (which: 'waiting' | 'marked' = 'waiting') => staff().manualQuestion({ activityId: quiz.id, group: null, slot: 2, which, size: 20, page: 1 })
    const { answers } = await page()
    expect(answers.map((one) => [one.name, one.review.response?.text, one.mark])).toEqual(
      ['Ada Lovelace', 'Grace Hopper', 'Alan Turing'].map((name) => [name, 'Because the axis is tilted.', { points: '', comment: '' }]),
    )
    const typed = (index: number, points: string, comment = '') => ({
      id: answers[index]?.id as number,
      points,
      comment,
      was: answers[index]?.mark as { points: string; comment: string },
    })
    const save = (...marks: ReturnType<typeof typed>[]) => staff().manualSave({ activityId: quiz.id, marks })

    await expect(save(typed(0, '0.5'), typed(1, '7'))).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect((await s.answer(ids[0] as number, 'essay')).points).toBeNull()
    expect(await save(typed(0, '1.0', 'Well put.'), typed(1, '0'), typed(2, ''))).toBe(2)
    expect(await s.answer(ids[0] as number, 'essay')).toMatchObject({ points: 1, feedback: 'Well put.', marked_by: s.teacher.id })
    expect([(await s.attempt(ids[1] as number)).status, (await s.attempt(ids[2] as number)).status]).toEqual(['graded', 'submitted'])
    expect((await page()).answers.map((one) => one.name)).toEqual(['Alan Turing'])
    expect((await page('marked')).answers.map((one) => [one.marker, one.mark.points])).toEqual([
      ['Theo Teacher', '1'],
      ['Theo Teacher', '0'],
    ])
    await expect(staff().manualQuestion({ activityId: quiz.id, group: null, slot: 99, which: 'all', size: 20, page: 1 })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  test('two people do not overwrite each other unseen', async () => {
    const quiz = await s.quiz({}, {}, ['essay'])
    const id = await s.finished(quiz)
    const { id: answerId } = await s.answer(id, 'essay')
    const none = { points: '', comment: '' }
    const other = await s.t.make.teacher(s.course)
    await s.t.as(other).quizzes.mark({ id, answerId, points: '0.75', comment: '' })
    const save = (was: typeof none | null) => staff().manualSave({ activityId: quiz.id, marks: [{ id: answerId, points: '0.25', comment: '', was }] })
    await expect(save(none)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect((await s.answer(id, 'essay')).points).toBe(0.75)
    expect(await save({ points: '0.75', comment: '' })).toBe(1)
    expect((await s.answer(id, 'essay')).points).toBe(0.25)
    // Whoever has read that another person marked it too, may still replace that mark.
    await s.t.as(other).quizzes.mark({ id, answerId, points: '1', comment: '' })
    expect(await save(null)).toBe(1)
    expect((await s.answer(id, 'essay')).points).toBe(0.25)
  })

  test('reaches only finished attempts of this quiz', async () => {
    const quiz = await s.quiz({}, {}, ['essay'])
    const elsewhere = await s.answer(await s.finished(await s.quiz({}, {}, ['essay'])), 'essay')
    const open = await s.start(quiz)
    await s.save(open, 'essay', right.essay)
    for (const { id } of [elsewhere, await s.answer(open, 'essay')]) {
      await expect(staff().manualSave({ activityId: quiz.id, marks: [{ id, points: '1', comment: '', was: { points: '', comment: '' } }] })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }
  })
})

describe('statistics', () => {
  test('follow the chosen attempts', async () => {
    const quiz = await s.quiz({ max_attempts: null })
    await s.finished(quiz, s.student, {})
    await s.finished(quiz)
    await s.finished(quiz, await named('Grace Hopper'), {})
    const figures = (from: 'highest' | 'first') => staff().statistics({ activityId: quiz.id, group: null, from })
    const best = await figures('highest')
    expect(best).toMatchObject({ used: 2, counts: { first: 2, all: 3 }, averages: { first: 0, highest: 50, last: 50 } })
    expect(best.averages.all).toBeCloseTo(100 / 3)
    expect(best.rows[0]).toMatchObject({ number: 1, type: 'Multiple choice', facility: 50, attempts: 2, intended: 25 })
    expect(best.rows[0]?.guess).toBeCloseTo(100 / 3)
    expect(best.rows[2]?.guess).toBeNull()
    expect((await figures('first')).rows[0]?.facility).toBe(0)
  })

  test('say nothing without attempts or without questions', async () => {
    for (const quiz of [await s.quiz(), await s.quiz({}, {}, [])]) {
      expect(await staff().statistics({ activityId: quiz.id, group: null, from: 'highest' })).toMatchObject({ used: 0, averages: { all: null } })
      expect(await grades(quiz)).toMatchObject({ total: 0, rows: [], average: null })
      expect(await staff().manual({ activityId: quiz.id, group: null })).toEqual([])
    }
  })

  test('the formulas', () => {
    const values = [2, 4, 4, 4, 5, 5, 7, 9]
    expect([mean(values), median(values)]).toEqual([5, 4.5])
    expect(deviation(values)).toBeCloseTo(2.13809, 4)
    // The values a spreadsheet gives for SKEW() and KURT().
    expect(skewness(values)).toBeCloseTo(0.81849, 4)
    expect(kurtosis(values)).toBeCloseTo(0.94063, 4)
    expect([mean([]), skewness([1, 1, 1])]).toEqual([null, null])

    // Two questions that agree completely.
    const agree = [0, 1, 1]
    expect(reliability([agree, agree], [0, 2, 2]).consistency).toBeCloseTo(100)
    expect(reliability([agree, agree], [0, 2, 2]).error_ratio).toBeCloseTo(0, 1)

    const [one, other] = questionFigures([agree, [1, 0, 0]], [1, 3])
    expect(one?.facility).toBeCloseTo(66.6667, 3)
    expect(one?.discrimination).toBeCloseTo(-100)
    expect(other?.intended).toBe(75)
  })
})

test('with separate groups an assistant sees and marks only their own', async () => {
  const quiz = await s.quiz({}, { group_mode: 'separate' }, ['single_choice', 'essay'])
  const mine = await s.finished(quiz)
  const grace = await named('Grace Hopper')
  await s.finished(quiz, grace)
  const assistant = await s.t.make.assistant(s.course)
  const group = await s.t.make.groupOf(s.course, [grace, assistant], { name: 'Late shift' })
  const api = s.t.as(assistant).quizzes

  expect(names(await grades(quiz, {}, assistant))).toEqual(['Grace Hopper'])
  expect(names(await api.responses({ activityId: quiz.id, ...usual, parts: [] }))).toEqual(['Grace Hopper'])
  expect((await api.manual({ activityId: quiz.id, group: null }))[0]).toMatchObject({ waiting: 1 })
  expect((await api.home({ activityId: quiz.id })).staff?.attempts).toBe(1)
  expect((await api.frame({ activityId: quiz.id })).groups).toEqual({ mode: 'separate', choices: [{ id: group.id, name: 'Late shift' }], everyone: false })
  expect((await s.t.http(assistant).get(`/activities/${quiz.id}/reports/download?report=grades&format=csv`)).body).not.toContain('Ada Lovelace')
  await expect(api.review({ id: mine })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  const { id: answerId } = await s.answer(mine, 'essay')
  await expect(api.manualSave({ activityId: quiz.id, marks: [{ id: answerId, points: '1', comment: '', was: { points: '', comment: '' } }] })).rejects.toMatchObject({
    code: 'NOT_FOUND',
  })
})
