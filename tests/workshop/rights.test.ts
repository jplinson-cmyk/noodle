import { beforeEach, describe, expect, test } from 'vitest'
import type { Activity } from '../../server/core/activities.ts'
import { allocationDefaults, type Phase } from '../../shared/workshop.ts'
import type { Everybody, Outcome, Role } from '../kit/index.ts'
import { makeScene, notFound, refused, type Scene } from './scene.ts'

let s: Scene
let all: Everybody
let activity: Activity
beforeEach(async () => {
  s = await makeScene()
  // Two students in two groups; the assistant reaches the one of `student`.
  all = await s.t.everybody(s.course)
  activity = await s.workshop({ examples_mode: 'voluntary' })
})

type Expected = Partial<Record<Role, Outcome>>
/** What most calls do: staff only, and a stranger does not know the workshop. */
const table = (students: Outcome, assistant: Outcome, teachers: Outcome, own: Expected = {}): Record<Role, Outcome> => ({
  ...{ guest: 'login', stranger: 404, student: students, otherStudent: students, assistant, teacher: teachers, manager: teachers, administrator: teachers },
  ...own,
})
const at = () => ({ activityId: activity.id })
const form = { strategy: 'accumulative' as const, rows: [{ description: 'New', max_points: 10, weight: 1 }] }
const words = { title: 'Mine', body: 'Text', uploads: [], removed: [] }

describe('every call asks', () => {
  test('the pages', async () => {
    await s.phase(activity, 'submission')
    await all.expectRights((api) => api.workshop.header(at()), table('ok', 'ok', 'ok'))
    await all.expectRights((api) => api.workshop.home(at()), table('ok', 'ok', 'ok'))
    await all.expectRights((api) => api.workshop.report(at()), table(403, 'ok', 'ok'))
    await all.expectRights((api) => api.workshop.allocations(at()), table(403, 'ok', 'ok'))
    await all.expectRights((api) => api.workshop.form(at()), table(403, 403, 'ok'))
    await all.expectRights((api) => api.workshop.submissionForm({ ...at(), example: 'new' }), table(403, 403, 'ok'))
    await all.expectRights((api) => api.workshop.submissionForm({ ...at(), example: null }), table('ok', 403, 403))
  })

  test('what changes the workshop', async () => {
    const other = await s.submit(activity, all.otherStudent)
    await all.expectRights((api) => api.workshop.changePhase({ ...at(), to: 'evaluation' }), table(403, 403, 'ok'))
    await all.expectRights((api) => api.workshop.calculate({ ...at(), strictness: 3 }), table(403, 403, 'ok'))
    await all.expectRights((api) => api.workshop.allocateAtRandom({ ...at(), ...allocationDefaults }), table(403, 403, 'ok'))
    await all.expectRights((api) => api.workshop.schedule({ ...at(), ...allocationDefaults, enabled: false }), table(403, 403, 'ok'))
    await all.expectRights((api) => api.workshop.saveForm({ ...at(), form }), table(403, 403, 'ok'))
    await all.expectRights((api) => api.workshop.saveExample({ ...at(), id: null, ...words }), table(403, 403, 'ok'))
    // The assistant does not reach this student. The second time the work is taken.
    await all.expectRights((api) => api.workshop.allocate({ ...at(), author: other.id, reviewer: all.student.id }), table(403, 404, 400, { teacher: 'ok' }))
    const [one] = await s.assessments(other)
    await all.expectRights((api) => api.workshop.deallocate({ ...at(), id: one?.id ?? 0 }), table(403, 404, 404, { teacher: 'ok' }))
  })

  test('what is done with work', async () => {
    const { id } = await s.submit(activity, all.student)
    const one = { ...at(), id }
    const grade = { points: 10, feedback: '', publish: false }
    // Another student does not know that it exists.
    const work = (own: Outcome, staff: Outcome) => table(404, staff, staff, { student: own })
    await s.phase(activity, 'evaluation')
    await all.expectRights((api) => api.workshop.submission(one), work('ok', 'ok'))
    await all.expectRights((api) => api.workshop.saveGrade({ ...one, ...grade }), work(403, 'ok'))
    await all.expectRights((api) => api.workshop.saveReview({ ...one, assessmentId: 1, weight: 1, points: null, feedback: '' }), work(403, 404))
    // The writer only reads there that nobody can assess now.
    await all.expectRights((api) => api.workshop.assessment(one), work('ok', 'ok'))
    await all.expectRights((api) => api.workshop.submit({ ...at(), ...words }), table(403, 403, 403))
    await all.expectRights((api) => api.workshop.deleteSubmission(one), work(403, 403))
    const answers = await s.answers(activity, [5, 5])
    await all.expectRights((api) => api.workshop.assess({ ...one, answers, feedback: '' }), work(403, 'ok'))
  })
})

describe('by phase', () => {
  const can = async (phase: Phase, call: Parameters<Everybody['expectRights']>[0], expected: Record<Role, Outcome>) => {
    await s.set(activity, { phase })
    await all.expectRights(call, expected)
  }

  test('one hands in and takes back in the submission phase only', async () => {
    const { id } = await s.submit(activity, all.student)
    for (const phase of ['setup', 'assessment', 'evaluation', 'closed'] as const) {
      await can(phase, (api) => api.workshop.submit({ ...at(), ...words }), table(403, 403, 403))
      await can(phase, (api) => api.workshop.deleteSubmission({ ...at(), id }), table(404, 403, 403, { student: 403 }))
    }
    await can('submission', (api) => api.workshop.submit({ ...at(), ...words }), table('ok', 403, 403))
    await can('submission', (api) => api.workshop.deleteSubmission({ ...at(), id }), table(404, 404, 404, { student: 'ok' }))
  })

  test('staff assess while assessing and evaluating, and grade while evaluating', async () => {
    const { id } = await s.submit(activity, all.student)
    const answers = await s.answers(activity, [5, 5])
    const [assess, grade] = [
      { ...at(), id, answers, feedback: '' },
      { ...at(), id, points: 1, feedback: '', publish: false },
    ]
    for (const [phase, assessing, grading] of [
      ['setup', 403, 403],
      ['submission', 403, 403],
      ['assessment', 'ok', 403],
      ['evaluation', 'ok', 'ok'],
      ['closed', 403, 403],
    ] as const) {
      await can(phase, (api) => api.workshop.assess(assess), table(404, assessing, assessing, { student: phase === 'assessment' ? 404 : 403 }))
      await can(phase, (api) => api.workshop.saveGrade(grade), table(404, grading, grading, { student: 403 }))
    }
  })

  test('nobody assesses their own work without being asked, or work they were not given', async () => {
    const { id } = await s.submit(activity, all.student)
    await s.set(activity, { phase: 'assessment' })
    const one = { ...at(), id, answers: await s.answers(activity, [5, 5]), feedback: '' }
    await expect(s.t.as(all.student).workshop.assess(one)).rejects.toMatchObject(notFound)
    await expect(s.t.as(all.otherStudent).workshop.assess(one)).rejects.toMatchObject(notFound)
    await s.allocate(activity, { id }, all.student)
    await s.t.as(all.student).workshop.assess(one)
    // Assessed work stays.
    await s.set(activity, { phase: 'submission' })
    await expect(s.t.as(all.student).workshop.deleteSubmission({ ...at(), id })).rejects.toMatchObject(refused())
  })

  test('published work is for everyone who reaches the writer, once the workshop is closed', async () => {
    const { id } = await s.submit(activity, s.student)
    await s.db.updateTable('workshop_submissions').set({ is_published: true }).where('id', '=', id).execute()
    const read = (user: { id: number }) => s.t.as(user).workshop.submission({ ...at(), id })
    await s.set(activity, { phase: 'evaluation' })
    await expect(read(s.classmate)).rejects.toMatchObject(notFound)
    await s.set(activity, { phase: 'closed' })
    // Neither is in a group, so with separate groups they do not see each other.
    await expect(read(all.otherStudent)).rejects.toMatchObject(notFound)
    expect((await s.t.as(all.otherStudent).workshop.home(at())).published).toEqual([])
    await s.db.updateTable('courses').set({ group_mode: 'none' }).where('id', '=', s.course.id).execute()
    expect(await read(all.otherStudent)).toMatchObject({ work: { author: 'Ada First' }, assessments: [], points: null, evaluation: null })
    expect((await s.t.as(all.otherStudent).workshop.home(at())).published).toMatchObject([{ id }])
  })
})

test('ids from another workshop, and ids that cannot be, are not found', async () => {
  const work = await s.submit(activity, s.student)
  const example = await s.example(activity)
  await s.allocate(activity, work, s.classmate)
  const [allocation] = await s.assessments(work)
  const other = await s.workshop()
  await s.phase(other, 'evaluation')
  const staff = s.t.as(all.teacher).workshop
  for (const id of [work.id, Number.MAX_SAFE_INTEGER]) {
    await expect(staff.submission({ activityId: other.id, id })).rejects.toMatchObject(notFound)
    await expect(staff.assessment({ activityId: other.id, id })).rejects.toMatchObject(notFound)
    await expect(staff.saveGrade({ activityId: other.id, id, points: 1, feedback: '', publish: false })).rejects.toMatchObject(notFound)
  }
  await expect(staff.submissionForm({ activityId: other.id, example: example.id })).rejects.toMatchObject(notFound)
  await expect(staff.saveExample({ activityId: other.id, id: example.id, ...words })).rejects.toMatchObject(notFound)
  await expect(staff.deallocate({ activityId: other.id, id: allocation?.id ?? 0 })).rejects.toMatchObject(notFound)
  // Somebody's work is no example, and a page is no workshop.
  await expect(staff.submissionForm({ activityId: activity.id, example: work.id })).rejects.toMatchObject(notFound)
  const page = await s.make.activity({ course_id: s.course.id, section_id: s.section.id, type: 'page' })
  await expect(staff.form({ activityId: page.id })).rejects.toMatchObject(notFound)
  await expect(staff.home({ activityId: Number.MAX_SAFE_INTEGER })).rejects.toMatchObject(notFound)
})

test('an assistant without groups runs the workshop but does not change its form', async () => {
  await s.db.updateTable('courses').set({ group_mode: 'none' }).where('id', '=', s.course.id).execute()
  const api = s.t.as(all.assistant).workshop
  await api.changePhase({ ...at(), to: 'assessment' })
  await api.allocations(at())
  await expect(api.form(at())).rejects.toMatchObject(refused())
  await expect(api.submissionForm({ ...at(), example: 'new' })).rejects.toMatchObject(refused())
  const home = await api.home(at())
  expect(home).toMatchObject({ runsAll: true })
  expect(home.tasks.setup.map((task) => task.url ?? null)).toEqual([null, null, null, null])
  // No way to a page that says no.
  const links = async (user: { id: number }) => (await s.t.as(user).workshop.header(at())).links.map((link) => link.label)
  expect(await links(all.assistant)).toEqual(['Workshop', 'Submissions allocation'])
  expect(await links(all.teacher)).toEqual(['Workshop', 'Settings', 'Assessment form', 'Submissions allocation'])
  expect(await links(all.student)).toEqual([])
})
