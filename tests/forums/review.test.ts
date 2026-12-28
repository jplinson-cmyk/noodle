import { beforeEach, expect, it } from 'vitest'
import { makeScene, refused, wrong } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})

it('lets a person start one discussion in an each-person forum, also when two requests arrive together', async () => {
  const forum = await s.forum({ type: 'eachuser' })
  const answers = await Promise.allSettled(Array.from({ length: 8 }, () => s.start(s.student, forum)))
  expect(answers.filter((answer) => answer.status === 'fulfilled')).toHaveLength(1)
  expect(answers.find((answer) => answer.status === 'rejected')).toMatchObject({ reason: refused })
  expect((await s.board(s.student, forum)).total).toBe(1)
})

it('does not turn the one discussion of a student into the topic of a single forum', async () => {
  const forum = await s.forum()
  await s.start(s.student, forum, { body: 'My own words.' })
  await expect(s.change(forum, { type: 'single' })).rejects.toMatchObject(
    wrong({ 'settings.type': 'This forum already has a discussion, so it cannot become a single discussion. Remove the discussion first.' }),
  )
  expect((await s.board(s.student, forum)).total).toBe(1)
})

it('holds the post limit when many requests arrive together', async () => {
  const forum = await s.forum({ block_period_days: 1, block_threshold: 3 })
  const discussionId = await s.start(s.teacher, forum)
  const answers = await Promise.allSettled(Array.from({ length: 8 }, () => s.reply(s.student, discussionId)))
  expect(answers.filter((answer) => answer.status === 'fulfilled')).toHaveLength(3)
})
