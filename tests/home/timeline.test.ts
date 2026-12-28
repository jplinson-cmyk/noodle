import { beforeEach, expect, test } from 'vitest'
import type { Db } from '../../server/db/client.ts'
import { readCalendarPage } from '../../server/modules/home/calendar.ts'
import { courseOverview } from '../../server/modules/home/courses.ts'
import { timeline } from '../../server/modules/home/timeline.ts'
import type { TimelineChoices } from '../../shared/home.ts'
import { type Given, type Kit, makeKit, type Row } from '../kit/index.ts'

let t: Kit
let course: Row<'courses'>
let student: Row<'users'>
beforeEach(async () => {
  t = await makeKit()
  await t.at('2026-03-10 08:00:00')
  course = await t.make.course({ title: 'Marine biology' })
  student = await t.make.student(course)
})
const days = (count: number) => new Date(Date.now() + count * 86_400_000)
const essay = (title: string, more: Given<'activities'> = {}, settings: Given<'assignments'> = {}) => t.make.assignment({ course_id: course.id, title, ...more }, settings)
const read = async (user: Row<'users'> = student) => (await t.as(user).home.timeline()).rows
const titles = async (user?: Row<'users'>) => (await read(user)).map((row) => row.title)
const choose = (filter: TimelineChoices['filter'], user = student) => t.as(user).home.chooseTimeline({ filter })

test('a student sees what is due, in order, and the filters look ahead', async () => {
  await essay('Far away', { due_at: days(15) })
  await essay('Soon', { due_at: days(3) })
  await essay('Next year', { due_at: days(300) })
  await essay('No date')
  await essay('Late', { due_at: days(-1) })
  await essay('Forgotten', { due_at: days(-15) })
  await essay('Closed', { due_at: days(-2), closes_at: days(-1) })
  await essay('Not open yet', { due_at: days(4), opens_at: days(1) })
  await t.make.page({ course_id: course.id, title: 'Nothing to hand in', due_at: days(-1) })
  expect((await read()).map((row) => [row.title, row.overdue])).toEqual([
    ['Late', true],
    ['Soon', false],
    ['Far away', false],
    ['Next year', false],
  ])
  expect((await read())[1]).toMatchObject({ course: 'Marine biology', type: 'Assignment', note: 'Assignment is due', action: 'Add submission' })
  const byFilter: Record<string, string[]> = {}
  for (const filter of ['overdue', 'week', 'month', 'quarter', 'half'] as const) {
    await choose(filter)
    byFilter[filter] = await titles()
  }
  expect(byFilter).toEqual({ overdue: ['Late'], week: ['Soon'], month: ['Soon', 'Far away'], quarter: ['Soon', 'Far away'], half: ['Soon', 'Far away'] })
  await t.as(student).home.chooseTimeline({ sort: 'courses' })
  expect((await t.as(student).home.timeline()).chosen).toEqual({ filter: 'half', sort: 'courses' })
  await expect(choose('nonsense' as 'all')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

test('work that is handed in, also by the group, is done', async () => {
  const team = await essay('Team essay', { due_at: days(2) }, { team_submission: true })
  const forum = await t.make.forum({ course_id: course.id, title: 'Say hello', due_at: days(3) })
  const [mate, outsider] = [await t.make.student(course), await t.make.student(course)]
  const group = await t.make.groupOf(course, [student, mate])
  expect(await titles()).toEqual(['Team essay', 'Say hello'])
  await t.make.submission({ activity_id: team.id, user_id: mate.id, group_id: group.id, status: 'submitted' })
  await t.make.post({ discussion_id: (await t.make.discussion({ activity_id: forum.id })).id, user_id: student.id })
  expect([await titles(), await titles(mate), await titles(outsider)]).toEqual([[], ['Say hello'], ['Team essay', 'Say hello']])
  expect((await read(await t.make.teacher(course))).map((row) => row.note)).toEqual(['1 to mark'])
})

test('dates for one person or a group, and an extension, move the work', async () => {
  const kelp = await essay('Kelp essay', { due_at: days(-2), closes_at: days(-1) })
  const reef = await t.make.quiz({ course_id: course.id, title: 'Reef quiz', due_at: days(2) })
  const mate = await t.make.student(course)
  const group = await t.make.groupOf(course, [student])
  await t.make.assignmentOverride({ activity_id: kelp.id, user_id: student.id, due_at: days(5), closes_at: days(6) })
  await t.make.quizOverride({ activity_id: reef.id, user_id: null, group_id: group.id, due_at: days(10), opens_at: days(1) })
  expect([await titles(), await titles(mate)]).toEqual([['Kelp essay'], ['Reef quiz']])

  await t.make.submission({ activity_id: kelp.id, user_id: mate.id, extended_until: days(3) })
  expect(await titles(mate)).toEqual(['Reef quiz', 'Kelp essay'])
  await choose('overdue', mate)
  expect(await titles(mate)).toEqual([])
})

test('a student never sees what is hidden, not published or not theirs', async () => {
  const soon = { due_at: days(1) }
  await essay('Hidden', { ...soon, is_visible: false })
  await essay('In hidden section', { ...soon, section_id: (await t.make.section({ course_id: course.id, is_visible: false })).id })
  for (const [title, more, enrolment] of [
    ['Draft course', { is_published: false }, {}],
    ['Course I left', {}, { ended_at: days(-1) }],
    ['Deleted course', { deleted_at: days(-1) }, {}],
    ['Not my course', {}, null],
  ] as const) {
    const other = await t.make.course({ title, ...more })
    if (enrolment) await t.make.enrolment({ course_id: other.id, user_id: student.id, ...enrolment })
    await essay(`Essay of ${title}`, { ...soon, course_id: other.id })
  }
  await essay('Mine', soon)
  expect(await t.as(student).home.timeline()).toMatchObject({ courses: [{ title: 'Marine biology' }], rows: [{ title: 'Mine' }] })
})

test('staff see what waits for a mark, in their own courses and groups', async () => {
  const [kelp, quiz] = [await essay('Kelp essay'), await t.make.quiz({ course_id: course.id, title: 'Kelp quiz', due_at: days(-20) })]
  const all = await t.everybody(course)
  const hand = async (user: Row<'users'>, more: Given<'submissions'> = {}) => t.make.submission({ activity_id: kelp.id, user_id: user.id, status: 'submitted', ...more })
  await hand(all.student)
  await t.make.quizAttempt({ activity_id: quiz.id, user_id: all.otherStudent.id, status: 'submitted', submitted_at: new Date() })
  // Not waiting: a draft, a marked one, and the work of somebody who has left.
  await hand(await t.make.student(course), { status: 'draft' })
  await hand(await t.make.student(course), { status: 'graded' })
  const gone = await t.make.student(course)
  await hand(gone)
  await t.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', gone.id).execute()
  const other = await t.make.assignment({ title: 'Other teacher essay' })
  await t.make.submission({ activity_id: other.id, user_id: (await t.make.student({ id: other.course_id })).id, status: 'submitted' })

  const rows = async (user: Row<'users'>) => (await read(user)).map(({ title, note, url }) => [title, note, url])
  const work = [
    ['Kelp quiz', '1 to mark', `/activities/${quiz.id}/attempts`],
    ['Kelp essay', '1 to mark', `/activities/${kelp.id}/submissions`],
  ]
  expect(await rows(all.teacher)).toEqual(work)
  // The assistant has the first group only.
  expect(await rows(all.assistant)).toEqual([work[1]])
  expect(await rows(all.student)).toEqual([])
  expect(await rows(all.administrator)).toEqual([])
  await choose('week', all.teacher)
  expect(await rows(all.teacher)).toEqual([])
})

test('work to mark: the oldest date first, and without a date last', async () => {
  for (const [title, due_at] of [
    ['No date', null],
    ['Second', days(-1)],
    ['First', days(-2)],
  ] as const) {
    await t.make.submission({ activity_id: (await essay(title, { due_at })).id, user_id: student.id, status: 'submitted' })
  }
  expect(await titles(await t.make.teacher(course))).toEqual(['First', 'Second', 'No date'])
})

/** How many times the work asks the database. */
async function queries(work: (db: Db) => Promise<unknown>): Promise<number> {
  let count = 0
  const transformQuery = <Node>({ node }: { node: Node }) => {
    count++
    return node
  }
  await work(t.db.withPlugin({ transformQuery, transformResult: async ({ result }) => result }))
  return count
}

test('more courses and more work do not mean more queries', async () => {
  const teacher = await t.make.teacher(course)
  const fill = async (into: Row<'courses'>) => {
    const activity = await essay('One', { course_id: into.id, due_at: days(1) })
    await essay('Two', { course_id: into.id, due_at: days(-3), closes_at: days(-1), completion_rule: 'viewed' })
    await t.make.submission({ activity_id: activity.id, user_id: (await t.make.student(into)).id, status: 'submitted' })
  }
  const count = async (user: Row<'users'>) => {
    const ctx = await t.ctxOf(user)
    return [
      await queries((db) => timeline({ ...ctx, memo: new Map(), db })),
      await queries((db) => courseOverview({ ...ctx, memo: new Map(), db }, '', 1)),
      await queries((db) => readCalendarPage({ ...ctx, memo: new Map(), db }, { view: 'month', month: '', day: '', courseId: null, hidden: null })),
    ]
  }
  await fill(course)
  const before = [await count(student), await count(teacher)]
  for (let i = 0; i < 4; i++) {
    const more = await t.make.course()
    await t.make.enrolment({ course_id: more.id, user_id: student.id })
    await t.make.enrolment({ course_id: more.id, user_id: teacher.id, role: 'teacher' })
    await fill(more)
  }
  expect([await count(student), await count(teacher)]).toEqual(before)
})
