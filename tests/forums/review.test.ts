import { beforeEach, expect, it } from 'vitest'
import { makeScene, refused, wrong } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})

it('lets a person start one discussion in an each-person forum, also when two requests arrive together', async () => {
  const forum = await s.forum({ type: 'eachuser' })
  const answers = await Promise.allSettled([s.start(s.student, forum), s.start(s.student, forum), s.start(s.student, forum)])
  expect(answers.map((answer) => answer.status).sort()).toEqual(['fulfilled', 'rejected', 'rejected'])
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
