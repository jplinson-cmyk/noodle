import { beforeEach, describe, expect, test } from 'vitest'
import { record } from '../../server/core/gradebook.ts'
import { type Class, day, from, hour, makeClass, queries, refused, type Target, typed, type User, wrong } from './class.ts'

let c: Class
beforeEach(async () => {
  c = await makeClass()
})

const of = (work: { id: number }): Target => ({ submissionId: work.id })
const unsent = (user: User): Target => ({ activityId: c.activityId, key: String(user.id) })
const giveBack = (work: { id: number }, given: { note?: string; until?: Date | null } = {}, by = c.teacher) =>
  c.t.as(by).assignments.returnWork({ submissionId: work.id, note: given.note ?? 'Add sources.', until: given.until ? typed(given.until) : null })

describe('the page of one student', () => {
  test('shows the work, and goes on to the work that waits longest', async () => {
    const { ada, ben, make, course, teacher } = c
    await c.t.at('2026-03-02 10:00')
    const first = await c.sent(ada, { body: 'Ada wrote this' })
    await c.t.at('2026-03-02 11:00')
    const second = await c.sent(ben)
    await c.t.at('2026-03-02 12:00')
    const third = await c.sent(await make.student(course, { name: 'Cleo Third' }))

    const page = await c.grader(teacher, of(second))
    expect(page).toMatchObject({ student: { name: 'Ben Second', status: 'to_mark' }, place: 1, next: third.id, newest: null })
    expect(page.students.map((student) => student.name)).toEqual(['Ada First', 'Ben Second', 'Cleo Third'])
    expect((await c.grader(teacher, of(first))).work?.body).toBe('Ada wrote this')

    expect(await c.give(teacher, of(third), { points: 50 })).toEqual({ seen: 'hidden', next: first.id })
    await c.give(teacher, of(first), { points: 50 })
    expect((await c.give(teacher, of(second), { points: 50 })).next).toBeNull()
    expect((await c.grader(teacher, of(second), 'to_mark')).students.map((student) => student.name)).toEqual(['Ben Second'])
  })

  test('costs the same with many versions', async () => {
    const { ada, teacher } = c
    const count = async () => {
      const last = await c.work(ada)
      return queries(() => c.grader(teacher, of(last)))
    }
    await c.sent(ada, { number: 1, status: 'marked' })
    await c.sent(ada, { number: 2, body: 'two' })
    const few = await count()
    for (const number of [3, 4, 5, 6]) await c.sent(ada, { number, body: `version ${number}` })
    expect(await count()).toBeLessThanOrEqual(few)
  })

  test('shows every version, and takes a mark for the newest one only', async () => {
    const { ada, teacher } = c
    const first = await c.sent(ada, { body: 'one' })
    await c.sendNewer(ada, 'two')
    const second = await c.work(ada)
    const page = await c.grader(teacher, of(first))
    expect([page.newest, page.others.map((version) => version.body)]).toEqual([second.id, ['two']])
    expect(await wrong(c.give(teacher, of(first), { points: 10 }))).toEqual({ submission: 'The student has sent a newer version. Open that one instead.' })
    expect((await c.work(ada)).status).toBe('submitted')
    expect(await c.grade(ada)).toBeUndefined()
  })
})

describe('a mark', () => {
  test('goes to the gradebook with feedback and a file', async () => {
    const { ada, teacher } = c
    await c.setAssignment({ feedback_files: true })
    const sent = await c.sent(ada)
    await c.give(teacher, of(sent), { points: 72.25, feedback: 'Good **work**', uploads: [await c.upload(teacher, 'notes.txt')] })
    expect(await c.grade(ada)).toMatchObject({ points: 72.25, feedback: 'Good **work**', graded_by: teacher.id })
    expect((await c.work(ada)).status).toBe('marked')
    const page = await c.grader(teacher, of(sent))
    expect(page).toMatchObject({ points: 72.25, grade: '72.25 / 100.00', feedback: 'Good **work**', feedbackFiles: [{ name: 'notes.txt' }], isReleased: false })

    // Empty again: the file stays until somebody removes it.
    await c.give(teacher, of(sent), { points: 72.25 })
    expect((await c.grade(ada))?.feedback).toBeNull()
    await c.t.as(teacher).assignments.removeFeedbackFile({ target: of(sent), fileId: page.feedbackFiles[0]?.id ?? 0 })
    expect(await c.filesOf(sent.id, 'feedback')).toEqual([])
    await refused(c.t.as(teacher).assignments.removeFeedbackFile({ target: of(sent), fileId: page.feedbackFiles[0]?.id ?? 0 }), 404)
  })

  test('must fit the assignment', async () => {
    const { ada, teacher, t } = c
    await c.setAssignment({ feedback_files: false })
    const target = of(await c.sent(ada))
    const points = async (value: number | null) => (await wrong(c.give(teacher, target, { points: value }))).points
    expect(await points(-1)).toBe('Enter a mark from 0 to 100.')
    expect(await points(100.01)).toBe('Enter a mark from 0 to 100.')
    expect(await points(10.123)).toBe('Use at most 2 decimals.')
    expect(await points(null)).toBe('Enter a grade.')
    expect(await wrong(c.give(teacher, target, { points: 1, feedback: 'x'.repeat(50_001) }))).toHaveProperty('feedback')
    expect(await wrong(c.give(teacher, target, { points: 1, uploads: [await c.upload(teacher, 'a.txt')] }))).toHaveProperty('uploads')
    expect(await c.grade(ada)).toBeUndefined()

    const scale = await t.make.scale({ course_id: c.course.id, words: ['Poor', 'Fair', 'Good'] })
    await c.setItem({ type: 'scale', scale_id: scale.id, max_points: 3 })
    expect((await c.grader(teacher, target)).item.words).toEqual(['Poor', 'Fair', 'Good'])
    expect(await points(null)).toBe('Choose a grade.')
    expect(await points(4)).toBe('Choose a grade from the list.')
    expect(await points(1.5)).toBe('Choose a grade from the list.')
    await c.give(teacher, target, { points: 3 })
    expect((await c.grader(teacher, target)).grade).toBe('Good')
  })

  test('is not needed where the assignment has no grade', async () => {
    const { ada, teacher } = c
    await c.setItem({ type: 'none' })
    const target = of(await c.sent(ada))
    await c.give(teacher, target, { points: 12, feedback: 'Read this' })
    expect(await c.grade(ada)).toMatchObject({ points: null, feedback: 'Read this' })
    expect((await c.list(teacher)).toMark).toBe(0)
  })

  test('can be given without work, while a draft stays a secret', async () => {
    const { ada, ben, teacher } = c
    await c.give(teacher, unsent(ben), { points: 0, feedback: 'Nothing came' })
    expect(await c.grade(ben)).toMatchObject({ points: 0 })
    expect((await c.list(teacher, { show: 'not_submitted' })).rows).toMatchObject([
      { name: 'Ada First', hasMarkOnly: false },
      { name: 'Ben Second', hasMarkOnly: true, points: 0 },
    ])

    await c.save(ada, 'half a sentence')
    await c.give(teacher, unsent(ada), { points: 0 })
    expect(await c.work(ada)).toMatchObject({ status: 'draft', body: 'half a sentence' })
    await c.submit(ada)
    expect((await c.list(teacher)).toMark).toBe(1)
  })

  test('is refused when work came in while the marker saw none', async () => {
    const { ada, teacher } = c
    expect((await c.grader(teacher, unsent(ada))).work).toBeNull()
    await c.handIn(ada, 'just in time')
    expect(await wrong(c.give(teacher, unsent(ada), { points: 0 }))).toHaveProperty('submission')
    expect(await c.grade(ada)).toBeUndefined()
  })

  test('made in the gradebook takes the work off the list, and freezes it here', async () => {
    const { ada, ben, teacher, t } = c
    const sent = await c.sent(ada)
    const item = await c.item()
    await record(await t.ctxOf(teacher), item, ada.id, 33, { source: 'gradebook', markerId: teacher.id })
    expect((await c.list(teacher)).toMark).toBe(0)
    expect(await c.grader(teacher, of(sent))).toMatchObject({ frozen: 'gradebook', points: 33 })
    await c.give(teacher, of(sent), { points: 90, feedback: 'Lost' })
    expect((await c.grade(ada))?.points).toBe(33)

    const other = await c.sent(ben)
    await c.setItem({ locked: true })
    expect((await c.grader(teacher, of(other))).frozen).toBe('gradebook')
    await c.give(teacher, of(other), { points: 90 })
    expect((await c.grade(ben))?.points ?? null).toBeNull()
  })

  test('is not lost when a student sends a newer version at the same moment', async () => {
    const { ada, teacher } = c
    const sent = await c.sent(ada)
    await Promise.allSettled([c.give(teacher, of(sent), { points: 60 }), c.sendNewer(ada, 'newer')])
    const works = await c.works()
    const grade = await c.grade(ada)
    // One of the two came first: marked, and no newer version, or a newer version that waits without a mark.
    expect([works.length, grade?.points ?? null]).toEqual(works.length === 1 ? [1, 60] : [2, null])
  })
})

describe('release', () => {
  test('shows all marks and tells those who have one', async () => {
    const { ada, ben, teacher, assistant, t, activityId } = c
    await c.mark(await c.sent(ada), 60)
    await c.sent(ben)
    expect(await c.list(teacher)).toMatchObject({ isReleased: false, waiting: 1 })
    await refused(t.as(assistant).assignments.release({ activityId }), 403)
    await t.as(teacher).assignments.release({ activityId })
    expect((await c.mine(ada)).feedback?.grade).toBe('60.00 / 100.00')
    expect(await c.list(teacher)).toMatchObject({ isReleased: true, waiting: 0 })
    await t.jobs.all()
    expect((await t.notices(ada)).map((notice) => notice.type)).toEqual(['grade.released'])
    expect(await t.notices(ben)).toEqual([])
    expect((await c.give(teacher, of(await c.work(ben)), { points: 10 })).seen).toBe('shown')
  })
})

describe('returning work for another try', () => {
  test('starts a new version with what was there, and keeps the old mark', async () => {
    const { ada, teacher, t, activityId } = c
    await c.setAssignment({ feedback_files: true })
    await c.setItem({ is_visible: true })
    await t.at('2026-03-02 10:00')
    await c.set({ due_at: from(7 * day) })
    await c.handIn(ada, 'First answer', [await c.upload(ada, 'essay.txt')])
    const first = await c.work(ada)
    await c.give(teacher, of(first), { points: 40, feedback: 'Not yet', uploads: [await c.upload(teacher, 'why.txt')] })
    expect(await wrong(giveBack(first, { note: ' ' }))).toEqual({ note: 'Say what the student should change.' })
    await giveBack(first)

    const page = await c.mine(ada)
    expect(page).toMatchObject({ isReturned: true, returnNote: 'Add sources.', number: 2, canWrite: true, draft: { body: 'First answer', files: [{ name: 'essay.txt' }] } })
    expect(page.earlier).toMatchObject([{ number: 1, feedback: { grade: '40.00 / 100.00', comments: 'Not yet', files: [{ name: 'why.txt' }] } }])
    // Neither the notice nor the log carries the words of the teacher.
    await t.jobs.all()
    const [notice] = (await t.notices(ada)).filter((one) => one.type === 'assignment.returned')
    expect(notice).toMatchObject({ url: `/activities/${activityId}` })
    expect(JSON.stringify([notice, await c.events('submission.reopened')])).not.toContain('sources')
    expect((await c.list(teacher, { show: 'returned' })).rows).toMatchObject([{ name: 'Ada First' }])
    expect(await wrong(giveBack(first))).toEqual({ submission: 'This work was already returned to the student.' })
    expect(await c.works()).toHaveLength(2)

    await t.at('2026-03-02 11:00')
    await c.handIn(ada, 'Second answer')
    const second = await c.work(ada)
    await c.give(teacher, of(second), { points: 80, feedback: 'Better' })
    const after = await c.mine(ada)
    expect(after.feedback).toMatchObject({ grade: '80.00 / 100.00', comments: 'Better' })
    expect(after.earlier).toMatchObject([{ number: 1, feedback: { grade: '40.00 / 100.00' } }])
    expect((await c.grader(teacher, of(second))).others).toHaveLength(1)
  })

  test('needs a deadline that is still ahead', async () => {
    const { ada, teacher } = c
    await c.set({ due_at: from(-2 * day), closes_at: from(-day) })
    const sent = await c.sent(ada)
    expect((await c.grader(teacher, of(sent))).isClosed).toBe(true)
    expect(await wrong(giveBack(sent))).toEqual({ until: 'The assignment is closed, so choose a new deadline for this student.' })
    expect(await wrong(giveBack(sent, { until: from(-hour) }))).toEqual({ until: 'Choose a time in the future.' })
    await giveBack(sent, { until: from(day) })
    expect(await c.mine(ada)).toMatchObject({ extendedUntil: from(day), isReturned: true })
  })

  test('makes no sense after the end of the course', async () => {
    const sent = await c.sent(c.ada)
    await c.setCourse({ ends_at: from(-hour) })
    expect(await wrong(giveBack(sent, { until: from(day) }))).toEqual({ until: 'The course has ended, so no more work can be handed in.' })
  })

  test('hides a mark that the student has not seen', async () => {
    const { ada } = c
    const sent = await c.sent(ada)
    await c.mark(sent, 12, 'Hidden words')
    await giveBack(sent)
    expect(JSON.stringify(await c.home(ada))).not.toMatch(/Hidden words|12\.00/)
  })
})

describe('the marking workflow', () => {
  beforeEach(async () => {
    await c.setAssignment({ workflow: true, allocation: true })
    await c.setItem({ is_visible: true })
  })

  test('holds a mark back until it is released, and takes it back', async () => {
    const { ada, teacher, t } = c
    const target = of(await c.sent(ada))
    expect((await c.give(teacher, target, { points: 70, feedback: 'Held', state: 'in_review' })).seen).toBe('held')
    expect((await c.grade(ada))?.points ?? null).toBeNull()
    expect(await c.grader(teacher, target)).toMatchObject({ points: 70, feedback: 'Held', state: 'in_review', isReleased: false })
    expect(await c.mine(ada)).toMatchObject({ feedback: null, isMarked: false })
    await t.jobs.all()
    expect(await t.notices(ada)).toEqual([])
    expect((await c.list(teacher)).rows[0]).toMatchObject({ status: 'marked', points: 70, state: 'in_review', finalGrade: '–' })

    expect((await c.give(teacher, target, { points: 70, feedback: 'Held', state: 'released' })).seen).toBe('shown')
    expect((await c.mine(ada)).feedback).toMatchObject({ grade: '70.00 / 100.00', comments: 'Held' })
    await t.jobs.all()
    expect(await t.notices(ada)).toHaveLength(1)

    await c.apply(teacher, [ada.id], { do: 'state', state: 'in_marking' })
    expect((await c.mine(ada)).feedback).toBeNull()
    expect((await c.grader(teacher, target)).points).toBe(70)
  })

  test('leaves reviewing and releasing to the teacher', async () => {
    const { ada, ben, teacher, assistant } = c
    const target = of(await c.sent(ada))
    expect((await c.grader(assistant, target)).states).toEqual(['not_marked', 'in_marking', 'marking_completed'])
    expect(await wrong(c.give(assistant, target, { points: 5, state: 'released' }))).toEqual({ state: 'Choose a marking state from the list.' })
    await refused(c.apply(assistant, [ada.id], { do: 'state', state: 'released' }), 403)
    await c.give(assistant, target, { points: 5, state: 'marking_completed' })

    await c.apply(teacher, [ada.id], { do: 'state', state: 'in_review' })
    expect((await c.grader(assistant, target)).frozen).toBe('review')
    await c.give(assistant, target, { points: 99, state: 'in_marking' })
    expect(await c.grader(teacher, target)).toMatchObject({ points: 5, state: 'in_review' })
    await c.sent(ben)
    expect(await c.apply(assistant, [ada.id, ben.id], { do: 'state', state: 'in_marking' })).toEqual({ done: 1, count: 2 })
  })

  test('a new state alone is no mark', async () => {
    const { ada, teacher } = c
    const target = of(await c.sent(ada))
    expect(await wrong(c.give(teacher, target, { state: null }))).toHaveProperty('state')
    await c.give(teacher, target, { state: 'in_marking' })
    expect(await c.work(ada)).toMatchObject({ status: 'submitted', workflow_state: 'in_marking' })
    expect((await c.list(teacher)).toMark).toBe(1)
  })

  test('gives each student a marker', async () => {
    const { ada, ben, teacher, assistant, make } = c
    const target = of(await c.sent(ada))
    await c.sent(ben)
    await c.give(teacher, target, { points: 5, state: 'in_marking', markerId: assistant.id })
    expect((await c.list(teacher, { allocated: String(assistant.id) })).rows).toMatchObject([{ name: 'Ada First', marker: 'Asta Assistant' }])
    expect((await c.list(teacher, { allocated: 'none' })).rows).toMatchObject([{ name: 'Ben Second' }])
    expect(await wrong(c.give(teacher, target, { points: 5, state: 'in_marking', markerId: ben.id }))).toHaveProperty('markerId')
    // An assistant sees no such field, and sending it changes nothing.
    expect(await c.grader(assistant, target)).toMatchObject({ mayAllocate: false, markers: [], markerId: null })
    await c.give(assistant, target, { points: 5, state: 'in_marking', markerId: null })
    expect((await c.work(ada)).marker_id).toBe(assistant.id)

    await c.apply(teacher, [ben.id], { do: 'marker', markerId: assistant.id })
    expect((await c.list(assistant, { show: 'mine' })).rows).toMatchObject([{ name: 'Ben Second' }])
    await refused(c.apply(teacher, [ben.id], { do: 'marker', markerId: (await make.user()).id }), 404)
    await refused(c.apply(assistant, [ben.id], { do: 'marker', markerId: null }), 403)
  })

  test('has no button for everybody at once', () => refused(c.t.as(c.teacher).assignments.release({ activityId: c.activityId }), 403))
})

describe('who can mark', () => {
  test('nobody marks themselves', async () => {
    const { ada, make, course, t, activityId } = c
    const boss = await make.manager({ name: 'Mona Manager' })
    await make.enrolment({ course_id: course.id, user_id: boss.id, role: 'student' })
    const own = await c.sent(boss)
    await expect(c.give(boss, of(own), { points: 100 })).rejects.toThrow()
    await c.sent(ada)
    await c.apply(boss, [boss.id, ada.id], { do: 'lock' })
    expect((await c.work(boss)).locked).toBe(false)
    expect((await c.work(ada)).locked).toBe(true)
    const list = await c.list(boss)
    expect(list.next).toBe(String(ada.id))
    const mine = list.rows.find((row) => row.isMe)
    const cells = { points: '100', feedback: '', print: mine?.print ?? '' }
    expect((await t.as(boss).assignments.saveQuick({ ...c.scope, typed: { [String(boss.id)]: cells } })).saved).toBe(0)
    expect(activityId && (await c.grade(boss))).toBeUndefined()
  })

  test('not somebody who lost the role, and not work of another type or a deleted assignment', async () => {
    const { ada, assistant, teacher, db, make, course } = c
    const sent = await c.sent(ada)
    await db.deleteFrom('enrolments').where('user_id', '=', assistant.id).execute()
    await refused(c.give(assistant, of(sent), { points: 5 }), 404)
    const page = await make.page({ course_id: course.id })
    await refused(c.grader(teacher, { activityId: page.id, key: String(ada.id) }), 404)
    await refused(c.grader(teacher, { activityId: c.activityId, key: String(teacher.id) }), 404)
    await c.set({ deleted_at: new Date() })
    await refused(c.grader(teacher, of(sent)), 404)
  })

  test('with separate groups, an assistant reaches the own group only', async () => {
    const { ada, ben, assistant, teacher, make, course, t, activityId } = c
    await c.set({ group_mode: 'separate' })
    await make.groupOf(course, [ada, assistant], { name: 'Red' })
    const blue = await make.groupOf(course, [ben], { name: 'Blue' })
    const [mine, theirs] = [await c.sent(ada), await c.sent(ben)]
    expect((await c.list(assistant)).rows.map((row) => row.name)).toEqual(['Ada First'])
    await c.grader(assistant, of(mine))
    await refused(c.grader(assistant, of(theirs)), 404)
    await refused(c.give(assistant, of(theirs), { points: 1 }), 404)
    await refused(c.list(assistant, { group: blue.id }), 404)
    expect(await wrong(c.apply(assistant, [ben.id], { do: 'lock' }))).toHaveProperty('bulk')
    const typedMark = { [String(ben.id)]: { points: '9', feedback: '', print: 'x' } }
    expect((await t.as(assistant).assignments.saveQuick({ ...c.scope, typed: typedMark })).errors).toEqual({ [String(ben.id)]: 'This student is not in your list.' })
    expect((await t.http(assistant).get(`/activities/${activityId}/submissions/download?only=${ben.id}`)).statusCode).toBe(404)
    expect((await c.list(teacher, { group: blue.id })).rows.map((row) => row.name)).toEqual(['Ben Second'])
  })
})
