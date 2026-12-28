import { beforeEach, expect, test } from 'vitest'
import * as attempts from '../../server/modules/lesson/attempts.ts'
import { makeScene, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const lessonOf = (id: number, user = s.student) => s.t.as(user).lesson.home({ activityId: id })

test('a student goes through a lesson and gets a grade', async () => {
  const activity = await s.lesson({ shows_progress: true, shows_score: true, max_points: 10, allows_review: true }, { completion_rule: 'submitted' })
  await s.page(activity, 'content', 'Introduction', [{ id: 'go', text: 'Begin' }])
  await s.choice(activity, 'one', { feedback: 'Well **done**' })
  await s.choice(activity, 'two', {}, { jump: 'next' })
  expect(await lessonOf(activity.id)).toMatchObject({ mayStart: true, inProgress: false, pages: 3, attempts: [], staff: false, mayEdit: false })

  const p = await s.play(activity)
  expect(p.view).toMatchObject({ page: { title: 'Introduction', choices: [{ id: 'go', text: 'Begin' }] }, progress: 0, finished: false, mayLookBack: false })
  await p.press('nope')
  expect(p.title).toBe('Introduction')
  await p.press('go')
  expect(p.view).toMatchObject({ page: { title: 'one', type: 'choice', several: false } })
  expect(p.view.progress).toBeCloseTo(33.33, 1)

  await expect(p.answer(null)).rejects.toMatchObject(wrong({ response: 'Answer the question first.' }))
  await expect(p.answer('zzz')).rejects.toMatchObject(wrong({ response: 'Answer the question first.' }))
  expect(await p.answer('r')).toEqual({ is_correct: null, feedback: 'Well **done**', texts: ['Right one'], retry: false })
  expect(p.view).toMatchObject({ page: { title: 'two' }, score: { earned: 1, possible: 1 } })
  // The key never reaches the browser.
  expect(JSON.stringify(p.view)).not.toMatch(/"(jump|points|feedback)"/)

  expect(await p.answer('w')).toBeNull()
  expect(p.view).toMatchObject({
    finished: true,
    outOfTime: false,
    page: null,
    score: { earned: 1, possible: 2, percent: 50 },
    progress: 100,
    mayLookBack: true,
    mayStartAgain: false,
  })
  expect(await s.attempts(activity)).toMatchObject([{ percent: 50, is_preview: false, number: 1 }])
  expect([await s.grade(activity), await s.done(activity)]).toEqual([5, [s.student.id]])

  // Once only, and nothing more can be answered.
  await p.answer('r', (await s.answers(activity)).at(-1)?.lesson_page_id)
  expect(await s.answers(activity)).toHaveLength(2)
  expect(await lessonOf(activity.id)).toMatchObject({ mayStart: false, takenOnce: true, mayLookBack: true, attempts: [{ percent: 50 }] })
  await expect(s.play(activity)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(await s.t.as(s.student).lesson.current({ activityId: activity.id })).toBeNull()
  const review = await s.t.as(s.student).lesson.attempt(p.at)
  expect(review).toMatchObject({
    percent: 50,
    name: null,
    questions: [
      { title: 'one', tries: [{ texts: ['Right one'], is_correct: true }] },
      { title: 'two', tries: [{ is_correct: false, points: 0 }] },
    ],
  })
})

test('every kind of question, an essay that a teacher marks, and marks that are not released', async () => {
  const activity = await s.lesson({ default_feedback: true, custom_scoring: true, allows_review: true })
  await s.page(activity, 'true_false', 'TF', [
    { id: 't', text: 'True', points: 1 },
    { id: 'f', text: 'False', jump: 'this' },
  ])
  await s.page(activity, 'short_answer', 'SA', [{ id: 'a', text: 'cod', points: 1 }])
  await s.page(activity, 'numeric', 'NU', [{ id: 'a', text: '42', points: 1 }])
  await s.page(activity, 'matching', 'MA', [{ id: 'right', points: 1 }, { id: 'wrong' }, { id: 'p', text: 'Cat', match: 'Meow' }, { id: 'q', text: 'Dog', match: 'Bark' }])
  await s.page(activity, 'essay', 'ES', [{ id: 'e', points: 6 }])

  const p = await s.play(activity)
  expect(await p.answer('t')).toMatchObject({ is_correct: true })
  expect(await p.answer('cod')).toMatchObject({ is_correct: true })
  expect(await p.answer('42')).toMatchObject({ is_correct: true })
  expect(p.view.page).toMatchObject({ title: 'MA', options: ['Bark', 'Meow'] })
  await expect(p.answer({})).rejects.toMatchObject(wrong({ response: 'Choose an answer for every line.' }))
  expect(await p.answer({ p: 1, q: 0 })).toMatchObject({ is_correct: true, texts: ['Cat = Meow', 'Dog = Bark'] })
  expect(await p.answer('My essay')).toMatchObject({ is_correct: null })
  expect(p.view).toMatchObject({ finished: true, score: { waiting: 1, percent: null } })
  expect(await s.grade(activity)).toBeNull()

  // 4 + 3 of 10.
  const teacher = s.t.as(s.teacher).lesson
  const at = { activityId: activity.id }
  const { essays } = await teacher.essays(at)
  expect(essays).toMatchObject([{ text: 'My essay', name: s.student.name, title: 'ES', max_points: 6, points: null, own: false }])
  expect(await teacher.home(at)).toMatchObject({ staff: { finished: 1, waiting: 1 } })
  const answerId = essays[0]?.id as number
  await expect(teacher.markEssay({ ...at, answerId, points: 7, feedback: null })).rejects.toMatchObject(wrong({ points: 'Use at most 6.' }))
  await teacher.markEssay({ ...at, answerId, points: 3, feedback: 'More detail, please' })
  expect(await teacher.essays(at)).toMatchObject({ total: 0, essays: [] })
  // The form that is open stays, and so does "All essays".
  expect(await teacher.essays({ ...at, marking: answerId })).toMatchObject({ total: 1 })
  expect(await teacher.essays({ ...at, all: true })).toMatchObject({ essays: [{ points: 3, feedback: 'More detail, please' }] })
  expect((await s.attempts(activity))[0]?.percent).toBe(70)
  expect(await s.grade(activity)).toBe(70)

  const student = s.t.as(s.student).lesson
  expect((await student.attempt(p.at)).questions.at(-1)?.tries).toMatchObject([{ comment: 'More detail, please', points: 3, is_correct: null }])
  await s.db.updateTable('grade_items').set({ is_visible: false }).where('activity_id', '=', activity.id).execute()
  const hidden = await student.attempt(p.at)
  expect(hidden).toMatchObject({ released: false, percent: null })
  expect(hidden.questions.flatMap((one) => one.tries).every((one) => one.comment === null && one.points === null && one.max_points === null && one.is_correct === null)).toBe(true)
  expect(await student.home(at)).toMatchObject({ released: false, attempts: [{ percent: null }] })
  expect((await student.end(p.at)).view.score).toBeNull()
  // Staff see them all the time.
  expect(await teacher.attempt(p.at)).toMatchObject({ released: true, percent: 70, name: s.student.name })
})

test('a lesson that does not say right or wrong does not send it to the browser', async () => {
  const activity = await s.lesson({ offers_retry: true, max_tries: 3 })
  await s.choice(activity, 'Tides', { feedback: 'Read page 4' })
  const answer = async (choice: string) => (await s.play(activity, await s.make.student(s.course))).answer(choice)
  expect(await answer('r')).toMatchObject({ is_correct: null, feedback: 'Read page 4' })
  expect(await answer('w')).toMatchObject({ is_correct: null, retry: true })
  await s.set(activity, { default_feedback: true })
  expect(await answer('r')).toMatchObject({ is_correct: true })
  expect(await answer('w')).toMatchObject({ is_correct: false, retry: true })
})

test('tries are limited and can be offered again', async () => {
  const activity = await s.lesson({ max_tries: 2, offers_retry: true, default_feedback: true })
  const question = await s.choice(activity, 'one')
  await s.choice(activity, 'two')
  const p = await s.play(activity)

  expect(await p.answer('w')).toMatchObject({ is_correct: false, retry: true })
  await p.step('retry', question)
  expect(p.title).toBe('one')
  expect(await p.answer('w')).toMatchObject({ is_correct: false, retry: false })
  expect(p.title).toBe('two')
  // No try left, so this does nothing.
  await p.step('retry', question)
  expect(p.title).toBe('two')

  // Back on a question without tries left, only going on is possible.
  await s.db.updateTable('lesson_attempts').set({ lesson_page_id: question }).execute()
  expect(await p.answer('r', question)).toBeNull()
  expect(p.view.page).toMatchObject({ title: 'one', noTries: true })
  expect(await s.answers(activity)).toHaveLength(2)
  await p.step('skip')
  expect(p.title).toBe('two')
  // There are tries left here, so the question cannot be passed over.
  await p.step('skip')
  expect(p.title).toBe('two')
})

test('the last question can be tried again before the lesson ends', async () => {
  const activity = await s.lesson({ max_tries: 2, offers_retry: true })
  const question = await s.choice(activity, 'one', {}, { jump: 'end' })
  const p = await s.play(activity)
  expect(await p.answer('w')).toMatchObject({ retry: true })
  expect(p.view).toMatchObject({ finished: false, page: null })
  await p.step('retry', question)
  await p.answer('r')
  expect(p.view).toMatchObject({ finished: true, score: { percent: 100 } })

  // Another student goes on instead, and a third one opens the page again.
  const third = await s.make.student(s.course)
  await (await s.play(activity, third)).answer('w')
  expect(await s.t.as(third).lesson.current({ activityId: activity.id })).toMatchObject({ finished: true, page: null, score: { percent: 0 } })
  const other = await s.play(activity, await s.make.student(s.course))
  await other.answer('w')
  await other.end()
  expect(other.view).toMatchObject({ finished: true, score: { percent: 0 } })
})

test('"end" does nothing in the middle of a lesson', async () => {
  const activity = await s.lesson()
  await s.choice(activity, 'one')
  const p = await s.play(activity)
  await p.end()
  expect(p.view).toMatchObject({ finished: false, page: { title: 'one' } })
})

test('an old tab cannot answer another question', async () => {
  const activity = await s.lesson({ max_tries: 0 })
  const first = await s.choice(activity, 'one')
  await s.choice(activity, 'two')
  const old = await s.play(activity)
  const p = await s.play(activity)
  await p.answer('r')

  expect(await old.answer('w', first)).toBeNull()
  expect(old.title).toBe('two')
  expect(await s.answers(activity)).toHaveLength(1)
})

test('after a right answer other questions can follow at random', async () => {
  const activity = await s.lesson({ after_correct: 'unanswered', pages_to_show: 2 })
  for (const title of ['one', 'two', 'three']) await s.choice(activity, title)
  const p = await s.play(activity)
  await p.answer('r')
  await p.answer('r')
  expect(p.view.finished).toBe(true)
  expect(new Set((await s.answers(activity)).map((answer) => answer.lesson_page_id)).size).toBe(2)
  expect(await s.grade(activity)).toBe(100)
})

test('too few answers cost points', async () => {
  const activity = await s.lesson({ min_questions: 4 })
  await s.choice(activity, 'one', { jump: 'end' })
  await s.choice(activity, 'two')
  await (await s.play(activity)).answer('r')
  expect(await s.grade(activity)).toBe(25)
})

test('retakes count as average or highest', async () => {
  const activity = await s.lesson({ allows_retakes: true })
  await s.choice(activity, 'one', {}, { jump: 'next' })
  await (await s.play(activity)).answer('r')
  const p = await s.play(activity)
  await p.answer('w')
  expect(p.view.mayStartAgain).toBe(true)
  expect(await s.grade(activity)).toBe(50)

  await s.edit(activity, { retake_grading: 'highest', max_points: 20 })
  expect(await s.grade(activity)).toBe(20)
  await s.edit(activity, { max_points: 40 })
  expect(await s.grade(activity)).toBe(40)
  expect((await s.attempts(activity)).map((attempt) => attempt.number)).toEqual([1, 2])
})

test('the password is asked, never sent, and guesses are limited', async () => {
  const activity = await s.lesson({ requires_password: true, password: 'sesame', allows_retakes: true })
  await s.choice(activity, 'one')
  const home = await lessonOf(activity.id)
  expect(home.needsPassword).toBe(true)
  expect(JSON.stringify(home)).not.toContain('sesame')
  await expect(s.play(activity)).rejects.toMatchObject(wrong({ password: 'That password is not right.' }))
  const p = await s.play(activity, s.student, 'sesame')
  // Going on asks nothing, and taking it again does.
  await s.play(activity)
  await p.answer('r')
  expect(p.view).toMatchObject({ mayStartAgain: true, needsPassword: true })
  await expect(s.play(activity)).rejects.toMatchObject(wrong({ password: 'That password is not right.' }))

  const guesser = await s.make.student(s.course)
  for (const n of [1, 2, 3, 4, 5]) await expect(s.play(activity, guesser, `guess ${n}`)).rejects.toMatchObject(wrong({ password: 'That password is not right.' }))
  await expect(s.play(activity, guesser, 'sesame')).rejects.toMatchObject(wrong({ password: 'Too many tries. Wait a minute and try again.' }))
  expect(await s.attempts(activity)).toHaveLength(1)
})

test('time runs out, also for somebody who never comes back', async () => {
  await s.t.at('2027-01-05 09:00')
  const activity = await s.lesson({ time_limit_minutes: 10 }, { completion_rule: 'submitted' })
  await s.choice(activity, 'one')
  await s.choice(activity, 'two')
  const p = await s.play(activity)
  expect(p.view.secondsLeft).toBe(600)
  await p.answer('r')
  const other = await s.make.student(s.course)
  await s.play(activity, other)

  await s.t.at('2027-01-05 09:11')
  await p.answer('r')
  expect(p.view).toMatchObject({ finished: true, outOfTime: true, score: { percent: 100 }, secondsLeft: null })
  const [mine, theirs] = await s.attempts(activity)
  expect(mine).toMatchObject({ percent: 100, finished_at: mine?.expires_at })
  expect(await s.answers(activity)).toHaveLength(1)

  expect(theirs?.finished_at).toBeNull()
  await s.t.jobs.run('lesson-attempts-finish')
  expect((await s.attempts(activity))[1]?.finished_at).toEqual(theirs?.expires_at)
  expect([await s.grade(activity, other), await s.done(activity)]).toEqual([0, [s.student.id, other.id].sort((a, b) => a - b)])
})

test('a lesson that closes ends open attempts', async () => {
  const activity = await s.lesson()
  await s.choice(activity, 'one')
  const p = await s.play(activity)
  const other = await s.make.student(s.course)
  await s.play(activity, other)
  await s.change(activity, { closes_at: new Date(Date.now() - 60_000) })

  await p.answer('r')
  expect(p.view).toMatchObject({ finished: true, outOfTime: false })
  expect(await s.answers(activity)).toHaveLength(0)
  expect(await lessonOf(activity.id)).toMatchObject({ mayStart: false })
  await s.t.jobs.run('lesson-attempts-finish')
  expect((await s.attempts(activity)).every((attempt) => attempt.finished_at)).toBe(true)
})

test('coming back to an open attempt, and starting over', async () => {
  const activity = await s.lesson({ shows_progress: true })
  await s.page(activity, 'content', 'Introduction', [{ id: 'go', text: 'Begin' }])
  await s.choice(activity, 'one')
  await (await s.play(activity)).press('go')
  expect(await lessonOf(activity.id)).toMatchObject({ inProgress: true, mayStart: false })
  expect((await s.play(activity)).title).toBe('one')

  const student = s.t.as(s.student).lesson
  await student.restart({ activityId: activity.id })
  const p = await s.play(activity)
  expect(p.title).toBe('Introduction')
  expect(await student.current({ activityId: activity.id })).toMatchObject({ attemptId: p.at.attemptId })
  expect(await s.attempts(activity)).toHaveLength(1)
})

test('the lesson menu', async () => {
  const activity = await s.lesson({ shows_menu: true, allows_retakes: true })
  const first = await s.page(activity, 'content', 'Introduction')
  const question = await s.choice(activity, 'one')
  const hidden = await s.page(activity, 'content', 'Secret page', undefined, { in_menu: false })
  const more = await s.page(activity, 'content', 'More')
  const p = await s.play(activity)
  expect(p.view.menu).toEqual([
    { id: first, title: 'Introduction' },
    { id: more, title: 'More' },
  ])
  await p.step('open', more)
  expect(p.title).toBe('More')
  for (const not of [question, hidden]) await expect(p.step('open', not)).rejects.toMatchObject({ code: 'NOT_FOUND' })

  // Only after a good attempt.
  await s.set(activity, { menu_min_percent: 80 })
  expect((await s.play(activity)).view.menu).toEqual([])
  await expect(p.step('open', first)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await s.db.updateTable('lesson_attempts').set({ finished_at: new Date(), percent: 80 }).execute()
  expect((await s.play(activity)).view.menu).toHaveLength(2)
})

test('a preview by staff leaves nothing that counts', async () => {
  const activity = await s.lesson({ requires_password: true, password: 'sesame', time_limit_minutes: 5 }, { completion_rule: 'submitted' })
  await s.choice(activity, 'one')
  const first = await s.play(activity, s.teacher)
  expect(first.view).toMatchObject({ preview: true, secondsLeft: null, page: { title: 'one' } })
  await first.answer('r')
  expect(first.view).toMatchObject({ finished: true, mayStartAgain: true, mayLookBack: false })
  const again = await s.play(activity, s.teacher)
  expect(again.title).toBe('one')

  expect([(await s.attempts(activity)).length, await s.db.selectFrom('grades').selectAll().execute(), await s.done(activity)]).toEqual([1, [], []])
  expect(await attempts.submitters(s.t.ctx, activity)).toEqual([])
  const teacher = s.t.as(s.teacher).lesson
  expect(await teacher.home({ activityId: activity.id })).toMatchObject({ preview: true, needsPassword: false, attempts: [], staff: { finished: 0 } })
  await expect(teacher.attempt(again.at)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('a new preview starts at the first page and erases the one before', async () => {
  const activity = await s.lesson()
  await s.page(activity, 'content', 'Introduction', [{ id: 'go', text: 'Begin' }])
  await s.choice(activity, 'one')
  const first = await s.play(activity, s.teacher)
  await first.press('go')
  expect(first.title).toBe('one')
  const again = await s.play(activity, s.teacher)
  expect(again.title).toBe('Introduction')
  expect((await s.attempts(activity)).map((one) => one.is_preview)).toEqual([true])
})

test('the end of a lesson leads to the next activity', async () => {
  const next = await s.make.page({ course_id: s.course.id, section_id: s.section.id, title: 'Tides' })
  const activity = await s.lesson({ next_activity_id: next.id, allows_retakes: true })
  await s.choice(activity, 'one')
  const p = await s.play(activity)
  expect(p.view.next).toBeNull()
  await p.answer('r')
  expect(p.view.next).toEqual({ id: next.id, title: 'Tides' })
  await s.change(next, { is_visible: false })
  expect((await s.t.as(s.student).lesson.end(p.at)).view.next).toBeNull()
})

test('a deleted page does not strand a student', async () => {
  const activity = await s.lesson()
  await s.page(activity, 'content', 'Introduction', [{ id: 'go', text: 'Begin' }])
  const question = await s.choice(activity, 'one')
  const p = await s.play(activity)
  await p.press('go')
  await s.t.as(s.teacher).lesson.deletePage({ activityId: activity.id, pageId: question })

  await p.answer('r', question)
  expect(p.title).toBe('Introduction')
  await p.press('go')
  expect(p.view.finished).toBe(true)
  expect(await s.t.as(s.teacher).lesson.attempt(p.at)).toMatchObject({ questions: [] })
})

test('one attempt belongs to one person', async () => {
  const activity = await s.lesson()
  await s.choice(activity, 'one')
  const p = await s.play(activity)
  const other = s.t.as(await s.make.student(s.course)).lesson
  await expect(other.end(p.at)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(other.answer({ ...p.at, pageId: p.pageId, given: 'r' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  // Nor to another lesson.
  const elsewhere = await s.lesson()
  await expect(s.t.as(s.student).lesson.end({ activityId: elsewhere.id, attemptId: p.at.attemptId })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('two clicks at the same moment count as one', async () => {
  const activity = await s.lesson({ max_tries: 0 })
  await s.choice(activity, 'one', {}, { jump: 'this' })
  await s.choice(activity, 'two')
  const api = s.t.as(s.student).lesson
  const both = await Promise.all([1, 2].map(() => api.start({ activityId: activity.id })))
  expect(new Set(both.map((one) => one.attemptId)).size).toBe(1)

  const p = await s.play(activity)
  await Promise.all([1, 2].map(() => api.answer({ ...p.at, pageId: p.pageId, given: 'r' })))
  expect(await s.answers(activity)).toHaveLength(1)
})

test('two people marking two essays of one attempt finish it together', async () => {
  const activity = await s.lesson({ custom_scoring: true })
  for (const title of ['First', 'Second']) await s.page(activity, 'essay', title)
  const p = await s.play(activity)
  await p.answer('Because')
  await p.answer('Because')
  const assistant = await s.make.assistant(s.course)
  const [one, two] = (await s.answers(activity)).map((answer) => answer.id) as [number, number]
  const mark = (user: typeof assistant, answerId: number) => s.t.as(user).lesson.markEssay({ activityId: activity.id, answerId, points: 1, feedback: null })
  await Promise.all([mark(s.teacher, one), mark(assistant, two)])
  expect([(await s.attempts(activity))[0]?.percent, await s.grade(activity)]).toEqual([100, 100])
})

test('marking two attempts of one lesson at once counts both', async () => {
  const activity = await s.lesson({ custom_scoring: true, allows_retakes: true })
  await s.page(activity, 'essay', 'First')
  for (let i = 0; i < 2; i++) await (await s.play(activity)).answer('Because')
  const [one, two] = (await s.answers(activity)).map((answer) => answer.id) as [number, number]
  const mark = (answerId: number, points: number) => s.t.as(s.teacher).lesson.markEssay({ activityId: activity.id, answerId, points, feedback: null })
  await Promise.all([mark(one, 1), mark(two, 0)])
  expect(await s.grade(activity)).toBe(50)
})

test('a new place after a deleted page is kept, also when it was picked at random', async () => {
  const activity = await s.lesson()
  await s.page(activity, 'cluster', 'Cluster')
  const inside = [await s.choice(activity, 'one'), await s.choice(activity, 'two'), await s.choice(activity, 'three'), await s.choice(activity, 'four')]
  await s.page(activity, 'end_of_cluster', 'End of cluster')
  const after = await s.page(activity, 'content', 'After', [{ id: 'go', text: 'Go' }])
  const p = await s.play(activity)
  await s.db.updateTable('lesson_attempts').set({ lesson_page_id: after }).execute()
  await s.t.as(s.teacher).lesson.deletePage({ activityId: activity.id, pageId: after })

  const api = s.t.as(s.student).lesson
  const shown = (await api.current({ activityId: activity.id }))?.page?.id as number
  expect(inside).toContain(shown)
  for (let i = 0; i < 8; i++) expect((await api.current({ activityId: activity.id }))?.page?.id).toBe(shown)
  await api.answer({ ...p.at, pageId: shown, given: 'r' })
  expect(await s.answers(activity)).toMatchObject([{ lesson_page_id: shown }])
})

test('an attempt ends when the teacher has deleted every page', async () => {
  const activity = await s.lesson()
  const only = await s.choice(activity, 'one')
  await s.play(activity)
  await s.t.as(s.teacher).lesson.deletePage({ activityId: activity.id, pageId: only })
  expect(await s.t.as(s.student).lesson.current({ activityId: activity.id })).toMatchObject({ finished: true, page: null })
})
