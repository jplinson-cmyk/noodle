import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { Activity } from '../../server/core/activities.ts'
import { inTransaction, systemContext } from '../../server/core/context.ts'
import { allocateAtRandom } from '../../server/modules/workshop/allocation.ts'
import { placeOf } from '../../server/modules/workshop/workshop.ts'
import { type AllocationOptions, allocationDefaults } from '../../shared/workshop.ts'
import type { Row } from '../kit/index.ts'
import { inDays, makeScene, notFound, refused, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const random = (activity: Activity, options: Partial<AllocationOptions> = {}) =>
  inTransaction(systemContext(s.db), async (ctx) => allocateAtRandom(ctx, await placeOf(ctx, activity.id, 'change'), { ...allocationDefaults, ...options }))

async function everyoneSubmits(activity: Activity, count: number): Promise<Row<'users'>[]> {
  const people = [s.student, s.classmate]
  for (let n = 3; n <= count; n++) people.push(await s.member(`Person ${n}`))
  for (const person of people) await s.submit(activity, person, `Work of ${person.name}`)
  return people
}

const pairs = (activity: Activity) =>
  s.db
    .selectFrom('workshop_assessments as one')
    .innerJoin('workshop_submissions as work', 'work.id', 'one.workshop_submission_id')
    .select(['work.user_id as author', 'one.user_id as reviewer'])
    .where('work.activity_id', '=', activity.id)
    .execute()
const counts = (ids: number[]) => new Set([...Map.groupBy(ids, (id) => id).values()].map((same) => same.length))

describe('at random', () => {
  test('is even and fills gaps only', async () => {
    const activity = await s.workshop()
    await everyoneSubmits(activity, 7)
    const idle = await s.member('Zed Idle')

    expect(await random(activity)).toEqual({ added: 21, missing: 0 })
    const all = await pairs(activity)
    expect(counts(all.map((pair) => pair.reviewer))).toEqual(new Set([3]))
    expect(counts(all.map((pair) => pair.author))).toEqual(new Set([3]))
    expect(all.filter((pair) => pair.author === pair.reviewer || pair.reviewer === idle.id)).toEqual([])

    expect(await random(activity)).toEqual({ added: 0, missing: 0 })
    expect(await random(activity, { count: 4 })).toEqual({ added: 7, missing: 0 })
  })

  test('counts by assessor, with people without work and oneself when asked', async () => {
    const activity = await s.workshop({ self_assessment: true })
    await everyoneSubmits(activity, 3)
    const idle = await s.member('Zed Idle')
    const options = { per: 'reviewer', count: 2, without_submission: true, self: true } as const
    expect(await random(activity, options)).toEqual({ added: 11, missing: 0 })
    const all = await pairs(activity)
    expect(all.filter((pair) => pair.reviewer === idle.id)).toHaveLength(2)
    expect(all.filter((pair) => pair.author === pair.reviewer)).toHaveLength(3)
    // Assessing oneself is not done twice, and not at all when the workshop does not want it.
    expect(await random(activity, options)).toEqual({ added: 0, missing: 0 })
    await s.set(activity, { self_assessment: false })
    expect(await random(activity, { ...options, replace: true })).toEqual({ added: 8, missing: 0 })
  })

  test('replacing keeps what is done, and too few people is reported', async () => {
    const activity = await s.workshop()
    const work = await s.submit(activity, s.student)
    await s.review(activity, work, s.classmate, [5, 5])
    await s.allocate(activity, await s.submit(activity, s.classmate), s.student)
    const [done] = await s.assessments(work)
    expect(await random(activity, { replace: true, count: 2 })).toEqual({ added: 1, missing: 2 })
    expect(await s.assessments(work)).toEqual([done])
  })

  test('respects groups', async () => {
    const activity = await s.workshop()
    const people = await everyoneSubmits(activity, 6)
    await s.make.groupOf(s.course, people.slice(0, 3))
    await s.make.groupOf(s.course, people.slice(3))
    const red = new Set(people.slice(0, 3).map((one) => one.id))
    const together = async () => new Set((await pairs(activity)).map((pair) => red.has(pair.author) === red.has(pair.reviewer)))

    await s.change(activity, { group_mode: 'separate' })
    expect(await random(activity)).toEqual({ added: 12, missing: 6 })
    expect(await together()).toEqual(new Set([true]))

    await s.change(activity, { group_mode: 'visible' })
    expect(await random(activity, { replace: true, other_groups: true })).toEqual({ added: 18, missing: 0 })
    expect(await together()).toEqual(new Set([false]))
  })

  test('leaves out who has left the course', async () => {
    const activity = await s.workshop()
    const [first] = await everyoneSubmits(activity, 4)
    await s.db
      .updateTable('enrolments')
      .set({ status: 'suspended' })
      .where('user_id', '=', first?.id ?? 0)
      .execute()
    expect(await random(activity, { count: 2 })).toEqual({ added: 6, missing: 0 })
    expect((await pairs(activity)).filter((pair) => pair.author === first?.id || pair.reviewer === first?.id)).toEqual([])
  })
})

test('a teacher allocates by hand', async () => {
  const { t, student, classmate, teacher } = s
  const activity = await s.workshop()
  const work = await s.submit(activity, student)
  const outsider = await s.make.user()
  const staff = t.as(teacher).workshop
  const at = { activityId: activity.id }
  expect(await staff.allocations(at)).toMatchObject({
    phase: 'setup',
    authors: [{ id: work.id, name: 'Ada First' }],
    reviewers: [{ name: 'Ada First' }, { name: 'Ben Second' }],
    rows: [
      { name: 'Ada First', title: 'My essay', assessedBy: [] },
      { name: 'Ben Second', title: null },
    ],
    plan: { enabled: false, options: allocationDefaults },
  })
  const choose = (reviewer: { id: number } | null, author: number | null = work.id) => staff.allocate({ ...at, author, reviewer: reviewer?.id ?? null })

  await expect(choose(null, null)).rejects.toMatchObject(wrong({ author: 'Choose a person.', reviewer: 'Choose a person.' }))
  await expect(choose(student)).rejects.toMatchObject(wrong({ reviewer: 'Self-assessment is off in this workshop, so choose someone else.' }))
  const twice = await Promise.allSettled([choose(classmate), choose(classmate)])
  expect(twice.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected'])
  await expect(choose(classmate)).rejects.toMatchObject(wrong({ reviewer: 'This person already assesses that work.' }))
  await expect(choose(outsider)).rejects.toMatchObject(notFound)
  await expect(choose(teacher)).rejects.toMatchObject(notFound)
  // An example is nobody's work.
  await expect(choose(classmate, (await s.example(activity)).id)).rejects.toMatchObject(notFound)

  const [one] = await s.assessments(work)
  expect(one?.user_id).toBe(classmate.id)
  expect((await staff.allocations(at)).rows).toMatchObject([{ assessedBy: [{ id: one?.id, name: 'Ben Second', done: false }] }, { assesses: [{ id: one?.id, name: 'Ada First' }] }])
  await staff.deallocate({ ...at, id: one?.id ?? 0 })
  expect(await s.assessments(work)).toEqual([])
  await s.set(activity, { self_assessment: true })
  await choose(student)
  // That leaves the work without an assessor for the planner.
  expect((await staff.home(at)).tasks.submission).toContainEqual(
    expect.objectContaining({ label: 'Allocate submissions', state: 'todo', detail: 'Expected: 2. Submitted: 1. To allocate: 1.' }),
  )
})

test('a teacher allocates at random and on a schedule', async () => {
  const { t, teacher } = s
  const activity = await s.workshop()
  await everyoneSubmits(activity, 4)
  const staff = t.as(teacher).workshop
  const at = { activityId: activity.id, ...allocationDefaults }
  await expect(staff.allocateAtRandom({ ...at, count: 0 })).rejects.toThrow('Enter a whole number from 1 to 30.')
  expect(await staff.allocateAtRandom({ ...at, count: 2 })).toEqual({ added: 8, missing: 0 })

  await expect(staff.schedule({ ...at, enabled: true })).rejects.toMatchObject(wrong({ enabled: 'Set a due date for submissions first.' }))
  await s.change(activity, { due_at: inDays(1) })
  await staff.schedule({ ...at, enabled: true, count: 5 })
  expect((await staff.allocations({ activityId: activity.id })).plan).toMatchObject({ enabled: true, options: { count: 5 }, outcome: null })
  await staff.schedule({ ...at, enabled: false })
  expect((await s.workshopOf(activity)).scheduled_allocation).toBeNull()
})

test('an assistant with groups reaches only those', async () => {
  const { t, student, classmate, teacher } = s
  const assistant = await s.make.assistant(s.course, { name: 'Ann Assistant' })
  const activity = await s.workshop({}, { group_mode: 'separate' })
  await s.make.groupOf(s.course, [student, assistant])
  const mine = await s.submit(activity, student, 'Inside work')
  const other = await s.submit(activity, classmate, 'Outside work')
  await s.allocate(activity, other, await s.member('Cara Third'))
  await s.phase(activity, 'assessment')
  const [theirs] = await s.assessments(other)
  const api = t.as(assistant).workshop
  const at = { activityId: activity.id }

  const report = await api.report(at)
  expect(report.rows.map((row) => row.work?.title)).toEqual(['Inside work'])
  await api.submission({ ...at, id: mine.id })
  await expect(api.submission({ ...at, id: other.id })).rejects.toMatchObject(notFound)
  const page = await api.allocations(at)
  expect(JSON.stringify(page)).not.toMatch(/Outside work|Ben Second/)
  expect(page.plan).toBeNull()
  // A group of others is no choice.
  expect((await api.report({ ...at, group: 999 })).groups.chosen).toBeNull()

  // The phase and the grades are everyone's.
  expect((await api.home(at)).runsAll).toBe(false)
  await expect(api.changePhase({ ...at, to: 'closed' })).rejects.toMatchObject(refused())
  await s.phase(activity, 'evaluation')
  expect((await api.home(at)).strictness).toBeNull()
  await expect(api.calculate({ ...at, strictness: 3 })).rejects.toMatchObject(refused())
  await expect(api.allocateAtRandom({ ...at, ...allocationDefaults })).rejects.toMatchObject(refused())
  await expect(api.schedule({ ...at, ...allocationDefaults, enabled: false })).rejects.toMatchObject(refused())
  await expect(api.deallocate({ ...at, id: theirs?.id ?? 0 })).rejects.toMatchObject(notFound)
  await expect(api.allocate({ ...at, author: other.id, reviewer: student.id })).rejects.toMatchObject(notFound)
  await expect(api.allocate({ ...at, author: mine.id, reviewer: classmate.id })).rejects.toMatchObject(notFound)
  expect((await t.as(teacher).workshop.report(at)).rows).toHaveLength(3)
})

test('an assistant with groups does not learn the names of people in other groups', async () => {
  const { t, student, teacher } = s
  const assistant = await s.make.assistant(s.course, { name: 'Ann Assistant' })
  const activity = await s.workshop({}, { group_mode: 'separate' })
  await s.make.groupOf(s.course, [student, assistant])
  const mine = await s.submit(activity, student, 'Inside work')
  await s.allocate(activity, mine, await s.member('Cara Third'))
  await s.phase(activity, 'assessment')
  const [theirs] = await s.assessments(mine)
  const at = { activityId: activity.id }

  const api = t.as(assistant).workshop
  for (const page of [await api.report(at), await api.allocations(at), await api.submission({ ...at, id: mine.id })]) expect(JSON.stringify(page)).not.toContain('Cara Third')
  // The number of the allocation is still there to take it back.
  expect((await api.allocations(at)).rows.flatMap((row) => row.assessedBy).map((one) => one.id)).toEqual([theirs?.id])
  expect(JSON.stringify(await t.as(teacher).workshop.report(at))).toContain('Cara Third')
})

test('the pages of staff need no more queries for more people', async () => {
  const activity = await s.workshop()
  const staff = s.t.as(s.teacher).workshop
  const count = async () => {
    const spy = vi.spyOn(s.db.getExecutor().constructor.prototype as { executeQuery: () => unknown }, 'executeQuery')
    const all: number[] = []
    for (const page of [staff.home, staff.report, staff.allocations]) {
      spy.mockClear()
      await page({ activityId: activity.id })
      all.push(spy.mock.calls.length)
    }
    spy.mockRestore()
    return all
  }
  await everyoneSubmits(activity, 3)
  await s.phase(activity, 'assessment')
  await random(activity, { count: 2 })
  await count()
  const few = await count()
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) await s.submit(activity, await s.member(`More ${n}`), `Extra ${n}`)
  await random(activity, { count: 2 })
  expect(few.every((one) => one > 3)).toBe(true)
  expect(await count()).toEqual(few)
})

test('long lists come in pages', async () => {
  const activity = await s.workshop()
  await s.phase(activity, 'submission')
  for (let n = 1; n <= 24; n++) await s.member(`Person ${String(n).padStart(2, '0')}`)
  const staff = s.t.as(s.teacher).workshop
  const first = await staff.report({ activityId: activity.id })
  expect([first.rows.length, first.total, first.perPage]).toEqual([25, 26, 25])
  expect((await staff.report({ activityId: activity.id, page: 2 })).rows.map((row) => row.name)).toEqual(['Person 24'])
})
