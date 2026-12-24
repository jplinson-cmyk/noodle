import { beforeEach, expect, test } from 'vitest'
import { type Activity, activityType, changeActivity, completionChoices } from '../../server/core/activities.ts'
import * as availability from '../../server/core/availability.ts'
import * as completion from '../../server/core/completion.ts'
import { inTransaction } from '../../server/core/context.ts'
import * as gradebook from '../../server/core/gradebook.ts'
import { settings } from '../../server/core/settings.ts'
import type { CompletionCriteria, CompletionRule } from '../../shared/course.ts'
import { date, inSeconds, makeScene, queries, rules, type Scene, waitsFor } from './scene.ts'

type Fact = Exclude<CompletionRule, 'none'>
let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const asks = (completion_rule: CompletionRule, more: Parameters<Scene['activity']>[0] = {}) => s.activity({ completion_rule, ...more })
const record = (activity: Activity, who: number | number[], fact: Fact) => completion.record(s.as(s.student), activity, who, fact)
const criteria = (completion_criteria: CompletionCriteria | null) => s.change('courses', s.course.id, { completion_criteria })
const progress = async (user = s.student) => (await completion.progress(s.as(user), [s.course.id], user.id)).get(s.course.id)
const waiting = async () => (await s.t.jobs.all()).filter((name) => name === 'courses.check-completion').length

test('only the fact the activity asks for counts, and once', async () => {
  const activity = await asks('submitted')
  await record(activity, s.student.id, 'viewed')
  await record(activity, s.student.id, 'manual')
  expect(await s.done(activity.id)).toEqual([])
  await record(activity, s.student.id, 'submitted')
  await record(activity, s.student.id, 'submitted')
  expect(await s.done(activity.id)).toEqual([s.student.id])
})

test('staff, people from outside and former students are never recorded', async () => {
  const activity = await asks('viewed')
  const former = await s.make.student(s.course)
  await s.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', former.id).execute()
  const others = [await s.make.administrator(), s.teacher, await s.make.assistant(s.course), await s.make.user(), former]
  await record(
    activity,
    others.map((user) => user.id),
    'viewed',
  )
  expect(await s.done(activity.id)).toEqual([])
})

test('nothing is recorded while the course or the site does not track completion', async () => {
  const activity = await asks('viewed')
  await s.change('courses', s.course.id, { completion_enabled: false })
  await record(activity, s.student.id, 'viewed')
  await s.change('courses', s.course.id, { completion_enabled: true })
  await settings.change(s.as(await s.make.administrator()), { completion_enabled: false })
  await record(activity, s.student.id, 'viewed')
  expect(await s.done(activity.id)).toEqual([])
  await settings.change(s.as(await s.make.administrator()), { completion_enabled: true })
  await record(activity, s.student.id, 'viewed')
  expect(await s.done(activity.id)).toEqual([s.student.id])
})

test('progress counts visible activities with a rule', async () => {
  const [done, hidden, deleted] = [await asks('viewed'), await asks('viewed'), await asks('viewed')]
  await asks('manual', { opens_at: inSeconds(86_400) })
  await asks('none')
  await asks('viewed', { section_id: (await s.make.section({ course_id: s.course.id, is_visible: false })).id })
  for (const activity of [done, hidden, deleted]) await record(activity, s.student.id, 'viewed')
  await s.change('activities', hidden.id, { is_visible: false })
  await s.change('activities', deleted.id, { deleted_at: new Date() })

  expect(await progress()).toEqual({ completed: 1, tracked: 2 })
  expect(await progress(await s.make.student(s.course))).toEqual({ completed: 0, tracked: 2 })
})

test('progress leaves out what this student is never shown', async () => {
  const later = date('from', 86_400)
  await asks('manual')
  await asks('manual', { availability: rules([later]) })
  await asks('manual', { availability: rules([{ ...later, show: false }]) })
  expect(await progress()).toEqual({ completed: 0, tracked: 2 })

  // Everything in a section they cannot go into is out of sight too.
  await s.change('sections', s.section.id, { availability: rules([later]) })
  expect(await progress()).toEqual({ completed: 0, tracked: 0 })
})

test('the course is completed once, and reopened only by losing a completion that counted then', async () => {
  const completedAt = async () => (await s.db.selectFrom('enrolments').select('completed_at').where('user_id', '=', s.student.id).executeTakeFirstOrThrow()).completed_at
  await s.t.at('2026-03-01 09:00')
  const [first, second] = [await asks('viewed'), await asks('manual')]
  await record(first, s.student.id, 'viewed')
  expect(await completedAt()).toBeNull()
  await record(second, s.student.id, 'manual')
  const finished = await completedAt()
  expect(finished).toEqual(new Date('2026-03-01T09:00:00Z'))

  await s.t.at('2026-03-02 09:00')
  const later = await asks('viewed')
  await completion.evaluateAll(s.t.ctx, s.course.id)
  expect(await completedAt()).toEqual(finished)
  await record(later, s.student.id, 'viewed')
  await completion.forget(s.as(s.student), later, (await s.make.student(s.course)).id)
  expect(await completedAt()).toEqual(finished)
  await completion.forget(s.as(s.student), second, s.student.id)
  expect(await completedAt()).toBeNull()
  expect([...(await s.done(first.id)), ...(await s.done(second.id)), ...(await s.done(later.id))]).toEqual([s.student.id, s.student.id])
})

test('two things finished at the same moment finish the course', async () => {
  for (let round = 0; round < 5; round++) {
    const student = await s.make.student(s.course)
    const two = [await asks('viewed'), await asks('viewed')]
    await criteria({ match: 'all', activities: { match: 'all', ids: two.map((activity) => activity.id) } })
    await Promise.all(two.map((activity) => completion.record(s.as(student), activity, student.id, 'viewed')))
    expect(await s.finished(student)).toBe(true)
  }
})

test('undoing a tick closes what it had opened, in the same request', async () => {
  const first = await asks('manual')
  const second = await asks('manual', { availability: rules([waitsFor(first.id)]) })
  const ctx = s.as(s.student)
  const open = async () => (await availability.check(ctx, second, s.student.id)).open
  await completion.record(ctx, first, s.student.id, 'manual')
  expect(await open()).toBe(true)
  await completion.forget(ctx, first, s.student.id)
  expect(await open()).toBe(false)
})

test('what staff set by hand stays until staff take it back', async () => {
  const activity = await asks('submitted')
  const staff = s.as(s.teacher)
  await completion.setByStaff(staff, activity, s.student.id, true)
  await completion.forget(s.as(s.student), activity, s.student.id)
  await completion.recheck(staff, activity)
  expect(await s.done(activity.id)).toEqual([s.student.id])
  await completion.setByStaff(staff, activity, s.student.id, false)
  expect(await s.done(activity.id)).toEqual([])
  expect(await s.audited('completion.changed')).toEqual([
    { student_id: s.student.id, done: true },
    { student_id: s.student.id, done: false },
  ])
})

// ---- The rule changes

const newRule = (activity: Activity, completion_rule: CompletionRule) => s.change('activities', activity.id, { completion_rule })

test('changing the rule removes old completions in one go', async () => {
  const count = async (students: number) => {
    const activity = await asks('manual')
    for (let n = 0; n < students; n++) await s.make.activityCompletion({ activity_id: activity.id, user_id: (await s.make.student(s.course)).id })
    const changed = await newRule(activity, 'submitted')
    const asked = await queries(s.db, (db) => completion.recheck({ ...s.as(s.teacher), db }, changed))
    expect(await s.done(activity.id)).toEqual([])
    await s.t.jobs.all()
    return asked
  }
  expect(await count(8)).toBe(await count(2))
})

test('whoever handed in work has also viewed the activity, but a tick says nothing', async () => {
  const [essay, page] = [await asks('submitted', { type: 'assignment' }), await asks('manual')]
  const ticked = await s.make.student(s.course)
  await s.make.submission({ activity_id: essay.id, user_id: s.student.id, status: 'submitted', submitted_at: new Date() })
  await record(essay, s.student.id, 'submitted')
  await record(page, ticked.id, 'manual')

  for (const activity of [essay, page]) await completion.recheck(s.as(s.teacher), await newRule(activity, 'viewed'))
  expect(await s.done(essay.id)).toEqual([s.student.id])
  expect(await s.done(page.id)).toEqual([])
})

test('completions stay when the add-on that could check them is gone', async () => {
  const activity = await asks('viewed', { type: 'gone_exam' })
  await s.make.activityCompletion({ activity_id: activity.id, user_id: s.student.id })
  for (const rule of ['submitted', 'viewed'] as const) {
    await completion.recheck(s.as(s.teacher), await newRule(activity, rule))
    expect(await s.done(activity.id)).toEqual([s.student.id])
  }
})

test('only types with marks offer "receive a grade"', () => {
  expect(completionChoices(activityType('quiz'))).toEqual(['none', 'manual', 'viewed', 'submitted', 'graded', 'passed'])
  expect(completionChoices(activityType('page'))).toEqual(['none', 'manual', 'viewed'])
})

// ---- Marks

async function assignment(rule: CompletionRule) {
  const activity = await asks(rule, { type: 'assignment', title: 'Essay' })
  const staff = () => s.as(s.teacher)
  const item = async () => gradebook.itemFor(staff(), activity)
  await gradebook.updateItem(staff(), await item(), { max_points: 100, pass_points: 50, is_visible: true })
  return {
    activity,
    update: async (values: gradebook.ItemData) => gradebook.updateItem(staff(), await item(), values),
    mark: async (points: number | null, student = s.student) => gradebook.record(staff(), await item(), student.id, points),
    flag: async (is_hidden: boolean) => gradebook.flag(staff(), await item(), s.student.id, { is_hidden }),
  }
}

test('any released mark can finish an activity, and a hidden one never does', async () => {
  const { activity, update, mark, flag } = await assignment('graded')
  const isDone = async () => (await s.done(activity.id)).includes(s.student.id)
  await mark(10)
  expect(await isDone()).toBe(true)
  await update({ is_visible: false })
  expect(await isDone()).toBe(false)
  await update({ is_visible: true })
  expect(await isDone()).toBe(true)
  await flag(true)
  expect(await isDone()).toBe(false)
  await flag(false)
  expect(await isDone()).toBe(true)
  await mark(null)
  expect(await isDone()).toBe(false)
})

test('a passing mark finishes an activity that asks for one, also after the pass mark changes', async () => {
  const { activity, update, mark } = await assignment('passed')
  await mark(40)
  expect(await s.done(activity.id)).toEqual([])
  await mark(60)
  expect(await s.done(activity.id)).toEqual([s.student.id])
  await update({ pass_points: 70 })
  expect(await s.done(activity.id)).toEqual([])
})

test('marks already given count when the rule becomes "receive a grade"', async () => {
  const { activity, mark } = await assignment('manual')
  const other = await s.make.student(s.course)
  await mark(10)
  await record(activity, other.id, 'manual')
  await completion.recheck(s.as(s.teacher), await newRule(activity, 'graded'))
  expect(await s.done(activity.id)).toEqual([s.student.id])
})

test('a course total counts only when it is released', async () => {
  await criteria({ match: 'all', grade: 50 })
  const { update, mark } = await assignment('none')
  await update({ max_points: 10, pass_points: null, is_visible: false })
  await mark(8)
  expect(await s.finished()).toBe(false)
  await update({ is_visible: true })
  await s.t.jobs.all()
  expect(await s.finished()).toBe(true)
  await mark(4)
  expect(await s.finished()).toBe(false)
})

test('gradebook changes ask for one check of the course, and only when they matter', async () => {
  const { update } = await assignment('none')
  await criteria({ match: 'all', grade: 50 })
  await s.t.jobs.all()
  await update({ title: 'Another title' })
  expect(await waiting()).toBe(0)
  await update({ weight: 30 })
  await update({ weight: 40 })
  expect(await waiting()).toBe(1)
})

// ---- The conditions of a course

test('any of the chosen activities, and the others do not matter', async () => {
  const [one, two] = [await asks('manual'), await asks('manual')]
  await record(one, s.student.id, 'manual')
  expect(await s.finished()).toBe(false)
  await criteria({ match: 'all', activities: { match: 'any', ids: [one.id, two.id] } })
  await completion.evaluateLater(s.as(s.teacher), s.course.id)
  expect(await waiting()).toBe(1)
  expect(await s.finished()).toBe(true)
})

test('one of several conditions can be enough', async () => {
  const task = await asks('manual')
  const both: CompletionCriteria = { match: 'all', activities: { match: 'all', ids: null }, self: true }
  await criteria(both)
  await record(task, s.student.id, 'manual')
  expect(await s.finished()).toBe(false)
  await criteria({ ...both, match: 'any' })
  await completion.evaluateAll(s.t.ctx, s.course.id)
  expect(await s.finished()).toBe(true)
})

test('a date condition is checked when the time comes', async () => {
  await s.t.at('2026-03-01 09:00')
  await criteria({ match: 'all', date: '2026-03-01T10:00:00Z' })
  await s.t.jobs.run('course-completion-dates')
  expect(await s.finished()).toBe(false)
  await s.t.at('2026-03-01 11:00')
  await s.t.jobs.run('course-completion-dates')
  expect(await s.finished()).toBe(true)
})

test('students say themselves that they are done only where the course asks for it', async () => {
  const allows = async () => completion.allowsSelf(s.as(s.student), await criteria(await current()))
  const current = async () => (await s.db.selectFrom('courses').select('completion_criteria').executeTakeFirstOrThrow()).completion_criteria as CompletionCriteria | null
  expect(await allows()).toBe(false)
  await criteria({ match: 'all', grade: 50 })
  expect(await allows()).toBe(false)
  await criteria({ match: 'all', self: true })
  expect(await allows()).toBe(true)
  await completion.completeSelf(s.as(s.student), s.course.id, s.student.id)
  expect(await s.finished()).toBe(true)
})

test('chosen activities that nobody can do any more are left out', async () => {
  const task = await asks('manual')
  await criteria({ match: 'all', activities: { match: 'all', ids: [task.id] }, self: true })
  await newRule(task, 'none')
  await completion.completeSelf(s.as(s.student), s.course.id, s.student.id)
  expect(await s.finished()).toBe(true)
})

test('the report says who met what', async () => {
  const task = await asks('manual')
  const course = await criteria({ match: 'all', activities: { match: 'all', ids: [task.id] }, grade: 40, self: true })
  const other = await s.make.student(s.course)
  await record(task, s.student.id, 'manual')
  const { labels, met } = await completion.conditions(s.as(s.teacher), course, [s.student.id, other.id, s.teacher.id])
  expect(labels).toEqual({ activities: '1 activity done', grade: 'Course total of at least 40%', self: 'Student marked the course complete' })
  expect(Object.fromEntries(met)).toEqual({
    [s.student.id]: { activities: true, grade: false, self: false },
    [other.id]: { activities: false, grade: false, self: false },
  })
})

test('nothing is kept of a change that fails', async () => {
  const activity = await asks('manual')
  const ctx = s.as(s.student)
  const failing = inTransaction(ctx, async (ctx) => {
    await completion.record(ctx, activity, s.student.id, 'manual')
    throw new Error('Something else went wrong.')
  })
  await expect(failing).rejects.toThrow('Something else')
  expect([await s.done(activity.id), await s.finished()]).toEqual([[], false])
})

test('a new rule on the form measures what people already did', async () => {
  const { activity, mark } = await assignment('manual')
  await mark(10)
  const form = { section_id: s.section.id, title: 'Essay', intro: null, show_description: false, is_visible: true, group_mode: 'none', grouping_id: null } as const
  const dates = { opens_at: null, due_at: null, closes_at: null, expected_completion_at: null }
  await changeActivity(s.as(s.teacher), activity, { ...form, ...dates, completion_rule: 'graded', settings: {} })
  expect(await s.done(activity.id)).toEqual([s.student.id])
})
