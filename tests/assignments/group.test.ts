import { strFromU8, unzipSync } from 'fflate'
import { beforeEach, describe, expect, test } from 'vitest'
import type { Row } from '../kit/index.ts'
import { type Class, day, from, makeClass, refused, typed, type User, wrong } from './class.ts'

let c: Class
let team: Row<'groups'>
beforeEach(async () => {
  c = await makeClass({ team_submission: true })
  team = await c.make.groupOf(c.course, [c.ada, c.ben], { name: 'Red' })
  await c.set({ completion_rule: 'submitted' })
})

const target = async () => ({ submissionId: (await c.work(c.ada)).id })

describe('the work of a group', () => {
  test('is one draft and one submission for all members', async () => {
    const { ada, ben, make, course, t, teacher } = c
    await c.save(ada, 'We wrote this', [await c.upload(ada, 'ours.txt')])
    expect(await c.mine(ben)).toMatchObject({ team: 'Red', draft: { body: 'We wrote this', files: [{ name: 'ours.txt' }] } })
    await c.save(ben, 'We changed this')
    await c.submit(ben)
    expect(await c.works()).toMatchObject([{ group_id: team.id, body: 'We changed this', status: 'submitted' }])
    expect(await c.done()).toEqual([ada.id, ben.id])
    expect((await c.mine(ada)).sent?.body).toBe('We changed this')

    const [file] = await c.filesOf((await c.works())[0]?.id ?? 0)
    expect((await t.http(ben).get(`/files/${file?.id}`)).statusCode).toBe(200)
    const other = await make.student(course, { name: 'Cleo' })
    await make.groupOf(course, [other], { name: 'Blue' })
    expect((await t.http(other).get(`/files/${file?.id}`)).statusCode).toBe(404)
    expect((await c.mine(other)).sent).toBeNull()
    // A group counts once as work that waits.
    expect((await c.list(teacher)).rows.map((row) => [row.name, row.group, row.status])).toEqual([
      ['Ada First', 'Red', 'to_mark'],
      ['Ben Second', 'Red', 'to_mark'],
      ['Cleo', 'Blue', 'not_submitted'],
    ])
  })

  test('stays in the list when a member comes into a second group', async () => {
    await c.handIn(c.ada, 'Ours')
    await c.make.groupOf(c.course, [c.ada], { name: 'Blue' })
    expect((await c.list(c.teacher)).rows.map((row) => [row.name, row.group, row.status])).toEqual([
      ['Ada First', 'Red', 'to_mark'],
      ['Ben Second', 'Red', 'to_mark'],
    ])
    expect((await c.grader(c.teacher, await target())).student.name).toBe('Ada First')
  })

  test('two members who start at once share one draft', async () => {
    await Promise.allSettled([c.save(c.ada, 'Ada'), c.save(c.ben, 'Ben')])
    expect(await c.works()).toHaveLength(1)
  })

  test('goes in when every member agreed, and a change asks again', async () => {
    const { ada, ben } = c
    await c.setAssignment({ team_all_submit: true })
    await c.save(ada, 'Together')
    expect(await c.submit(ada)).toEqual({ isSent: false })
    expect(await c.mine(ada)).toMatchObject({ hasAgreed: true, waitingFor: ['Ben Second'] })
    expect(await c.mine(ben)).toMatchObject({ hasAgreed: false })
    await c.save(ben, 'Together, better')
    expect(await c.mine(ada)).toMatchObject({ hasAgreed: false })
    expect((await Promise.all([c.submit(ada), c.submit(ben)])).filter((one) => one.isSent)).toHaveLength(1)
    expect((await c.work(ada)).status).toBe('submitted')
  })

  test('gives every member the same mark, or one member another', async () => {
    const { ada, ben, teacher } = c
    await c.setItem({ is_visible: true })
    await c.handIn(ada, 'Ours')
    const page = await c.grader(teacher, await target())
    expect(page).toMatchObject({ canSplit: true, student: { name: 'Ada First', group: 'Red' } })
    await c.give(teacher, await target(), { points: 60, feedback: 'All' })
    await c.give(teacher, { submissionId: (await c.work(ada)).id }, { points: 80, feedback: 'You', wholeGroup: false })
    expect([(await c.grade(ada))?.points, (await c.grade(ben))?.points]).toEqual([80, 60])
    expect((await c.mine(ada)).feedback?.comments).toBe('You')
    const quick = await c.list(teacher)
    const other = quick.rows.find((row) => row.name === 'Ben Second')
    await c.t.as(teacher).assignments.saveQuick({ ...c.scope, typed: { [String(ben.id)]: { points: '61', feedback: 'All', print: other?.print ?? '' } } })
    expect([(await c.grade(ada))?.points, (await c.grade(ben))?.points]).toEqual([80, 61])
  })

  test('keeps the feedback of each member with the older version', async () => {
    const { ada, ben, teacher, t } = c
    await c.setItem({ is_visible: true })
    await t.at('2026-03-02 10:00')
    await c.set({ due_at: from(7 * day) })
    await c.handIn(ada, 'One')
    const first = await target()
    await c.give(teacher, first, { points: 40, feedback: 'All' })
    await c.give(teacher, first, { points: 45, feedback: 'For Ada', wholeGroup: false })
    await t.as(teacher).assignments.returnWork({ ...first, note: 'Again', until: null })
    await t.at('2026-03-02 11:00')
    await c.handIn(ben, 'Two')
    await c.give(teacher, await target(), { points: 90, feedback: 'Great' })
    const old = async (user: User) => (await c.mine(user)).earlier[0]?.feedback
    expect(await old(ada)).toMatchObject({ grade: '45.00 / 100.00', comments: 'For Ada' })
    expect(await old(ben)).toMatchObject({ grade: '40.00 / 100.00', comments: 'All' })
    expect(JSON.stringify(await c.db.selectFrom('audit_events').select('data').execute())).not.toContain('For Ada')
  })

  test('has one extension and one lock for all', async () => {
    const { ada, ben, teacher, t, scope } = c
    await c.set({ due_at: from(-2 * day), closes_at: from(-day) })
    await t.as(teacher).assignments.extend({ ...scope, keys: [String(ada.id)], until: typed(from(day)) })
    expect((await c.mine(ben)).extendedUntil).toEqual(from(day))
    await c.handIn(ben, 'Still in time')
    expect((await c.mine(ada)).sent?.isLate).toBe(false)
  })

  test('counts for every ticked member of an action', async () => {
    const { ada, ben, teacher } = c
    expect(await c.apply(teacher, [ada.id, ben.id], { do: 'draft' })).toEqual({ done: 0, count: 2 })
    await c.handIn(ada, 'Ours')
    expect(await c.apply(teacher, [ada.id, ben.id], { do: 'draft' })).toEqual({ done: 2, count: 2 })
  })

  test('is not marked by a member', async () => {
    const { make, course } = c
    const boss = await make.manager()
    await make.enrolment({ course_id: course.id, user_id: boss.id, role: 'student' })
    await make.groupMember({ group_id: team.id, user_id: boss.id })
    await c.handIn(c.ada, 'Ours')
    await refused(c.give(boss, await target(), { points: 100 }), 403)
  })
})

describe('who has no group, or two', () => {
  test('works alone unless a group is needed', async () => {
    const { make, course, t, activityId } = c
    const loner = await make.student(course, { name: 'Lea Alone' })
    expect(await c.mine(loner)).toMatchObject({ team: null, teamProblem: null })
    await c.handIn(loner, 'Mine')
    expect((await c.work(loner)).group_id).toBeNull()

    await c.setAssignment({ team_require_group: true })
    const other = await make.student(course, { name: 'Leo Alone' })
    const page = await c.mine(other)
    expect(page.teamProblem).toBeTruthy()
    expect(page.canWrite).toBe(false)
    await expect(t.as(other).assignments.save({ activityId, body: 'x', uploads: [], statement: false })).rejects.toThrow()
    expect(await c.works()).toHaveLength(1)
  })

  test('cannot hand in for two groups', async () => {
    const { ada, make, course } = c
    await make.groupOf(course, [ada], { name: 'Blue' })
    expect((await c.mine(ada)).teamProblem).toBeTruthy()
    await expect(c.save(ada, 'x')).rejects.toThrow()
  })
})

test('the ZIP file has one folder for the group', async () => {
  const { ada, teacher, t, activityId } = c
  await c.handIn(ada, 'Ours', [await c.upload(ada, 'ours.txt', 'x')])
  const answer = await t.http(teacher).get(`/activities/${activityId}/submissions/download`)
  expect(Object.keys(unzipSync(answer.rawPayload)).sort()).toEqual(['red-group/1-ours.txt', 'red-group/online-text.md'])
})

describe('hidden names', () => {
  beforeEach(async () => {
    c = await makeClass({ blind: true, offline_worksheet: true, feedback_files: true })
  })

  test('are in nothing that staff get', async () => {
    const { ada, ben, teacher, assistant, t, activityId, scope } = c
    await c.handIn(ada, 'My words', [await c.upload(ada, 'essay.txt')])
    await t.as(ada).assignments.comment({ submissionId: (await c.work(ada)).id, body: 'Question' })
    const secret = new RegExp(`Ada|Ben|"${ada.id}"|:${ada.id}\\b|"${ben.id}"|:${ben.id}\\b`)
    const list = await c.list(teacher)
    expect(list).toMatchObject({ hidesNames: true, filters: expect.not.arrayContaining(['extended']) })
    expect(list.rows.map((row) => row.name)).toEqual([expect.stringMatching(/^Participant \d+$/), expect.stringMatching(/^Participant \d+$/)])
    const row = list.rows.find((one) => one.submissionId !== null)
    const sent = { submissionId: row?.submissionId ?? 0 }
    const page = await c.grader(assistant, sent)
    expect(page.student.name).toBe(row?.name)
    const comments = await t.as(teacher).assignments.comments(sent)
    expect(comments.comments).toMatchObject([{ writer: row?.name }])
    for (const answer of [list, page, comments, await c.home(teacher)]) expect(JSON.stringify(answer)).not.toMatch(secret)

    const http = t.http(teacher)
    const zip = unzipSync((await http.get(`/activities/${activityId}/submissions/download`)).rawPayload)
    expect(Object.keys(zip).join(' ')).not.toMatch(/ada|essay\.txt.*ada/i)
    expect(Object.keys(zip).every((name) => name.startsWith('participant-'))).toBe(true)
    const sheet = (await http.get(`/activities/${activityId}/submissions/worksheet`)).body
    expect(sheet).toContain(row?.name)
    expect(sheet).not.toMatch(/Ada|Ben/)
    const feedback = unzipSync((await http.get(`/activities/${activityId}/submissions/download?feedback=1`)).rawPayload)
    expect(strFromU8(feedback['grades.csv'] ?? new Uint8Array())).not.toMatch(/Ada|Ben/)

    // More time for one student needs a name, and the id of an account is no key here.
    await refused(t.as(teacher).assignments.extend({ ...scope, keys: [row?.key ?? ''], until: null }), 403)
    await refused(c.grader(teacher, { activityId, key: String(ada.id) }), 404)
    // The bell says that there is work, not whose.
    await c.setAssignment({ notify_graders: true })
    await c.handIn(ben, 'Mine')
    await t.jobs.all()
    expect(JSON.stringify([await t.notices(teacher), await t.mails()])).not.toMatch(/Ada|Ben/)
    // Students keep their own page as it is.
    expect((await c.mine(ada)).sent?.body).toBe('My words')
  })

  test('keep the marks until the teacher shows them', async () => {
    const { ada, teacher, assistant, t, activityId } = c
    await c.setItem({ is_visible: true })
    const sent = await c.sent(ada)
    const row = (await c.list(teacher)).rows.find((one) => one.submissionId === sent.id)
    expect((await c.give(teacher, { submissionId: sent.id }, { points: 88, feedback: 'Held' })).seen).toBe('held')
    expect(await c.grade(ada)).toBeUndefined()
    expect(row).toBeDefined()
    expect((await c.mine(ada)).feedback).toBeNull()
    await refused(t.as(teacher).assignments.release({ activityId }), 403)
    await refused(t.as(assistant).assignments.revealNames({ activityId }), 403)
    await t.as(teacher).assignments.revealNames({ activityId })
    expect(await c.grade(ada)).toMatchObject({ points: 88, feedback: 'Held', graded_by: teacher.id })
    expect((await c.mine(ada)).feedback?.grade).toBe('88.00 / 100.00')
    expect((await c.list(teacher)).rows.map((one) => one.name)).toEqual(['Ada First', 'Ben Second'])
    await refused(t.as(teacher).assignments.revealNames({ activityId }), 404)
  })

  test('numbers do not tell who is who, and never change', async () => {
    const { teacher, make, course } = c
    for (let number = 0; number < 5; number++) await make.student(course)
    const first = await c.list(teacher)
    const [again, other] = await Promise.all([c.list(teacher), c.list(c.assistant)])
    expect(again.rows.map((row) => row.key)).toEqual(first.rows.map((row) => row.key))
    expect(other.rows.map((row) => row.key)).toEqual(first.rows.map((row) => row.key))
    expect(new Set(first.rows.map((row) => row.key)).size).toBe(7)
  })
})

test('a student who wants two things at once does not send twice', async () => {
  const { ada } = c
  await c.handIn(ada, 'Ours')
  const answers = await Promise.allSettled([c.sendNewer(ada, 'a'), c.sendNewer(c.ben, 'b')])
  expect(answers.filter((answer) => answer.status === 'fulfilled')).toHaveLength(1)
  expect((await c.works()).map((work) => [work.number, work.status])).toEqual([
    [1, 'marked'],
    [2, 'submitted'],
  ])
  expect(await wrong(c.sendNewer(ada, null))).toHaveProperty('body')
})
