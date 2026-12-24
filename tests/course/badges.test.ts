import { beforeEach, expect, test } from 'vitest'
import { giveBadge, reviewBadges } from '../../server/core/badges.ts'
import * as completion from '../../server/core/completion.ts'
import type { BadgeCriteria } from '../../shared/course.ts'
import { makeScene, type Scene } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const badge = (criteria: BadgeCriteria, more: Parameters<Scene['make']['badge']>[0] = {}) => s.make.badge({ course_id: s.course.id, status: 'active', criteria, ...more })
const heldBy = async (user: { id: number }) => {
  const rows = await s.db.selectFrom('badge_awards').select('badge_id').where('user_id', '=', user.id).orderBy('badge_id').execute()
  return rows.map((row) => row.badge_id)
}

test('finishing activities earns the badges that ask for all or any of them', async () => {
  const [one, two] = [await s.activity({ completion_rule: 'viewed' }), await s.activity({ completion_rule: 'viewed' })]
  const all = await badge({ activities: [one.id, two.id], all: true })
  const any = await badge({ activities: [one.id, two.id], all: false })
  await badge({ activities: [one.id] }, { status: 'draft' })
  await badge({ manual: true })
  const bystander = await s.make.student(s.course)

  await completion.record(s.as(s.student), one, s.student.id, 'viewed')
  expect(await heldBy(s.student)).toEqual([any.id])
  await completion.record(s.as(s.student), two, s.student.id, 'viewed')
  expect(await heldBy(s.student)).toEqual([all.id, any.id])

  await s.t.jobs.run('badges-review')
  expect(await heldBy(s.student)).toEqual([all.id, any.id])
  expect(await heldBy(bystander)).toEqual([])
  const notices = await s.t.notices(s.student)
  expect(notices.map((notice) => notice.title).sort()).toEqual([all, any].map((one) => `You earned the badge "${one.name}"`).sort())
  const { hash } = await s.db.selectFrom('badge_awards').select('hash').where('badge_id', '=', all.id).executeTakeFirstOrThrow()
  expect(notices.map((notice) => notice.url)).toContain(`/badges/${hash}`)
})

test('finishing the course earns its badge, for students who are still in it', async () => {
  const task = await s.activity({ completion_rule: 'manual' })
  const own = await badge({ course: true })
  const left = await s.make.student(s.course)
  await s.db.updateTable('enrolments').set({ ended_at: new Date(), completed_at: new Date() }).where('user_id', '=', left.id).execute()

  await completion.record(s.as(s.student), task, s.student.id, 'manual')
  await reviewBadges(s.t.ctx)
  expect(await heldBy(s.student)).toEqual([own.id])
  expect(await heldBy(left)).toEqual([])
})

test('a badge of a deleted activity, a deleted course or a suspended person is not given', async () => {
  const task = await s.activity({ completion_rule: 'manual' })
  await s.make.activityCompletion({ activity_id: task.id, user_id: s.student.id })
  await badge({ activities: [task.id], all: true })

  await s.change('activities', task.id, { deleted_at: new Date() })
  await reviewBadges(s.t.ctx)
  await s.change('activities', task.id, { deleted_at: null })
  await s.change('courses', s.course.id, { deleted_at: new Date() })
  await reviewBadges(s.t.ctx)
  await s.change('courses', s.course.id, { deleted_at: null })
  await s.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', s.student.id).execute()
  await reviewBadges(s.t.ctx)
  expect(await heldBy(s.student)).toEqual([])
  await s.db.updateTable('users').set({ suspended_at: null }).where('id', '=', s.student.id).execute()
  await reviewBadges(s.t.ctx)
  expect(await heldBy(s.student)).toHaveLength(1)
})

test('by hand: an active badge, once, with who gave it', async () => {
  const [draft, active] = [await badge({ manual: true }, { status: 'draft' }), await badge({ manual: true })]
  for (const one of [draft, active, active]) await giveBadge(s.as(s.teacher), one, [s.student.id], s.teacher.id)
  const awards = await s.db.selectFrom('badge_awards').select(['badge_id', 'awarded_by']).execute()
  expect(awards).toEqual([{ badge_id: active.id, awarded_by: s.teacher.id }])
})
