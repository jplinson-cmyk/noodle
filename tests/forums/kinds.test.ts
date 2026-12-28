import { beforeEach, describe, expect, it } from 'vitest'
import { activityTypes } from '../../server/core/activities.ts'
import { inTransaction } from '../../server/core/context.ts'
import { quickChange } from '../../server/core/outline.ts'
import { addAnnouncements } from '../../server/modules/forums/type.ts'
import { containing, gone, makeScene, refused, wrong } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})
const type = () => activityTypes().get('forum') as NonNullable<ReturnType<ReturnType<typeof activityTypes>['get']>>

describe('a single simple discussion', () => {
  it('has one topic named after the forum, which the settings make and rename', async () => {
    const forum = await s.forum({ type: 'single' }, { title: 'Is Pluto a planet?', intro: 'Give one reason.' })
    const { single, create } = await s.board(s.student, forum)
    expect([create, typeof single]).toEqual([false, 'number'])
    const thread = await s.thread(s.student, single as number)
    expect(thread).toMatchObject({ single: true, title: 'Is Pluto a planet?', posts: [{ body: 'Give one reason.', depth: 0 }], newer: null, older: null })
    // Nobody is told twice, and the teacher is not subscribed by making a forum.
    expect(thread.follows).toBe(false)

    await s.change(forum, {}, { title: 'Is Pluto still a planet?', intro: '' })
    expect(await s.thread(s.student, single as number)).toMatchObject({ title: 'Is Pluto still a planet?', posts: [{ body: 'Is Pluto still a planet?' }] })
    await s.reply(s.student, single as number)
    expect((await s.thread(s.student, single as number)).posts).toHaveLength(2)
  })

  it('gets the new name of its forum from the course page, too', async () => {
    const forum = await s.forum({ type: 'single' }, { title: 'Is Pluto a planet?', intro: 'Give one reason.' })
    const single = (await s.board(s.student, forum)).single as number
    await quickChange(s.as(s.teacher), forum, { title: 'Pluto' })
    expect(await s.thread(s.student, single)).toMatchObject({ title: 'Pluto', posts: [{ body: 'Give one reason.' }] })
  })

  it('cannot be removed, moved, pinned or get a second topic', async () => {
    const forum = await s.forum({ type: 'single' })
    const elsewhere = await s.forum()
    const discussionId = (await s.board(s.teacher, forum)).single as number
    const api = s.t.as(s.teacher).forums
    await expect(api.remove({ discussionId })).rejects.toMatchObject(refused)
    await expect(api.pin({ discussionId, on: true })).rejects.toMatchObject(refused)
    await expect(api.move({ discussionId, activityId: elsewhere.id })).rejects.toMatchObject(refused)
    await expect(s.start(s.teacher, forum)).rejects.toMatchObject(refused)
    // Nor can one be moved into it.
    await expect(api.move({ discussionId: await s.start(s.student, elsewhere), activityId: forum.id })).rejects.toMatchObject(gone)
  })

  it('is refused for a forum with several discussions', async () => {
    const forum = await s.forum()
    const first = await s.start(s.student, forum)
    const second = await s.start(s.other, forum)
    await expect(s.change(forum, { type: 'single' })).rejects.toMatchObject(
      wrong({ 'settings.type': 'This forum already has several discussions, so it cannot become a single discussion.' }),
    )
    await s.t.as(s.teacher).forums.remove({ discussionId: first })
    await s.t.as(s.teacher).forums.remove({ discussionId: second })
    await s.change(forum, { type: 'single' })
    expect((await s.board(s.student, forum)).single).toBeGreaterThan(second)
  })
})

it('lets each person start one discussion', async () => {
  const forum = await s.forum({ type: 'eachuser' })
  const discussionId = await s.start(s.student, forum)
  await expect(s.start(s.student, forum)).rejects.toMatchObject(refused)
  expect(await s.board(s.student, forum)).toMatchObject({ create: false, createRefusal: 'You have already started your discussion here.' })
  await s.start(s.other, forum)
  await s.start(s.teacher, forum)
  // Who lost theirs may start again.
  await s.t.as(s.teacher).forums.remove({ discussionId })
  await s.start(s.student, forum)
})

it('hides answers in a question and answer forum until one of your own has settled', async () => {
  const forum = await s.forum({ type: 'qanda' })
  const discussionId = await s.start(s.teacher, forum, { title: 'Why is the sky blue?' })
  await expect(s.start(s.student, forum)).rejects.toMatchObject(refused)
  const answer = await s.reply(s.other, discussionId, { body: 'Because of scattering.' })
  await s.db.insertInto('post_ratings').values({ post_id: answer, user_id: s.teacher.id, rating: 5 }).execute()

  const api = s.t.as(s.student).forums
  const hidden = await s.thread(s.student, discussionId)
  expect([hidden.hidesReplies, hidden.posts.length, hidden.total]).toEqual([true, 1, 0])
  expect(JSON.stringify([hidden, await s.board(s.student, forum), await api.search({ activityId: forum.id, words: 'scattering' })])).not.toMatch(/scattering|Omar/)
  expect((await s.board(s.student, forum)).discussions).toMatchObject([{ replies: 0, unread: 1, last: { by: { name: 'Tomas Reyes' } } }])
  await expect(api.replyForm({ discussionId, postId: answer })).rejects.toMatchObject(gone)
  await expect(api.reply({ discussionId, postId: answer, body: 'Yes!' })).rejects.toMatchObject(gone)
  await expect(api.rate({ discussionId, postId: answer, rating: 1 })).rejects.toMatchObject(gone)

  await s.reply(s.student, discussionId, { body: 'Because of the sea?' })
  expect((await s.thread(s.student, discussionId)).posts.map((post) => !post.removed && post.body)).toEqual(['Who can help?', 'Because of the sea?'])
  await s.at(new Date(Date.now() + 31 * 60_000))
  expect(await s.thread(s.student, discussionId)).toMatchObject({ hidesReplies: false, total: 2 })
  expect((await s.board(s.student, forum)).discussions).toMatchObject([{ replies: 2, last: { by: { name: 'Priya Shah' } } }])
  expect(await s.thread(s.teacher, discussionId)).toMatchObject({ hidesReplies: false, total: 2 })
})

it('shows the first posts of a blog in the list, with their files', async () => {
  const forum = await s.forum({ type: 'blog' })
  const upload = await s.t.http(s.student).upload('reef.txt', 'Corals')
  await s.start(s.student, forum, { title: 'My reef', body: 'Day **one**.', uploads: [upload] })
  expect((await s.board(s.other, forum)).discussions).toMatchObject([{ title: 'My reef', opening: { body: 'Day **one**.', files: [{ name: 'reef.txt' }] } }])
  expect((await s.board(s.other, await s.forum())).discussions).toEqual([])
})

describe('the settings', () => {
  it('say what is wrong at the field', async () => {
    const at = (field: string) => wrong({ [`settings.${field}`]: containing('') })
    await expect(s.forum({ block_period_days: 1, block_threshold: 3, warn_threshold: 4 })).rejects.toMatchObject(at('warn_threshold'))
    await expect(s.forum({ rating_roles: 'staff', rating_from: '2026-05-02T10:00', rating_to: '2026-05-01T10:00' })).rejects.toMatchObject(at('rating_to'))
    await expect(s.forum({ rating_roles: 'staff', grade_type: 'value', grade_max: 10 })).rejects.toMatchObject(at('grade_type'))
    await expect(s.forum({ grade_type: 'value', grade_max: null })).rejects.toMatchObject(at('grade_max'))
    await expect(s.forum({ grade_type: 'value', grade_max: 20, pass_points: 21 })).rejects.toMatchObject(at('pass_points'))
    await expect(s.forum({ grade_type: 'scale', scale_id: null })).rejects.toMatchObject(at('scale_id'))
    await expect(s.forum({ type: 'chat' as never })).rejects.toMatchObject(at('type'))
    expect(await s.db.selectFrom('activities').select('id').execute()).toEqual([])
  })

  it('come back in the form as they were saved', async () => {
    const forum = await s.forum({
      type: 'blog',
      rating_roles: 'all',
      rating_aggregate: 'maximum',
      rating_max: 5,
      rating_from: '2026-05-01T10:00',
      lock_after_days: 7,
      completion_posts: 2,
    })
    const form = await type().load(s.as(s.teacher), forum)
    expect(form).toMatchObject({
      type: 'blog',
      rating_roles: 'all',
      rating_max: 5,
      rating_from: '2026-05-01T10:00',
      rating_to: null,
      lock_after_days: 7,
      completion_posts: 2,
      grade_type: 'none',
    })
    const before = await s.db.selectFrom('forums').selectAll().executeTakeFirstOrThrow()
    await s.change(forum, {})
    expect(await s.db.selectFrom('forums').selectAll().executeTakeFirstOrThrow()).toEqual({ ...before, updated_at: expect.any(Date) })
  })

  it('make no second discussion or grade item when they are saved twice', async () => {
    const forum = await s.forum({ type: 'single', grade_type: 'value', grade_max: 20 })
    await s.change(forum, {})
    const count = async (table: 'discussions' | 'posts' | 'grade_items') => (await s.db.selectFrom(table).select('id').execute()).length
    expect([await count('discussions'), await count('posts'), await count('grade_items')]).toEqual([1, 1, 1])
  })
})

it('is a board for announcements when students cannot start and the kind is general', async () => {
  const course = await s.make.course()
  const section = await s.make.section({ course_id: course.id })
  const board = await inTransaction(s.as(s.teacher), (ctx) => addAnnouncements(ctx, course, section))
  await s.make.teacher(course)
  await s.db.insertInto('enrolments').values({ course_id: course.id, user_id: s.student.id, role: 'student' }).execute()
  await s.db.insertInto('enrolments').values({ course_id: course.id, user_id: s.teacher.id, role: 'teacher' }).execute()
  expect(board).toMatchObject({ title: 'Announcements', type: 'forum', section_id: section.id })
  expect(await s.board(s.student, board)).toMatchObject({ announcements: true, create: false, canChoose: false, follows: true })

  const discussionId = await s.start(s.teacher, board)
  await expect(s.reply(s.student, discussionId)).rejects.toMatchObject(refused)
  expect(await s.thread(s.student, discussionId)).toMatchObject({ canReply: false })
  for (const kind of ['qanda', 'blog', 'eachuser'] as const) {
    expect((await s.board(s.student, await s.forum({ type: kind, students_can_start: false }))).announcements).toBe(false)
  }
})

it('starts again without discussions, and is copied without them', async () => {
  const forum = await s.forum({ grade_type: 'value', grade_max: 20, pass_points: 10, lock_after_days: 30 })
  const single = await s.forum({ type: 'single' }, { title: 'One topic', intro: 'Say hello.' })
  const discussionId = await s.start(s.student, forum)
  await s.reply(s.student, (await s.board(s.student, single)).single as number)

  await type().reset?.(s.as(s.teacher), forum)
  // Planned work has no person.
  await type().reset?.(s.t.ctx, single)
  expect((await s.board(s.student, forum)).total).toBe(0)
  await expect(s.thread(s.student, discussionId)).rejects.toMatchObject(gone)
  expect((await s.thread(s.student, (await s.board(s.student, single)).single as number)).posts).toMatchObject([{ body: 'Say hello.' }])

  await s.start(s.student, forum)
  for (const [from, posts] of [
    [forum, 0],
    [single, 1],
  ] as const) {
    const { id: _, ...columns } = from
    const copy = await s.make.activity({ ...columns, type: 'link' })
    await s.db.updateTable('activities').set({ type: 'forum' }).where('id', '=', copy.id).execute()
    await type().duplicate(s.t.ctx, from, { ...copy, type: 'forum' })
    const settings = await type().load(s.as(s.teacher), copy)
    expect(settings).toEqual(await type().load(s.as(s.teacher), from))
    const written = await s.db.selectFrom('posts').innerJoin('discussions', 'discussions.id', 'posts.discussion_id').select('posts.id').where('activity_id', '=', copy.id).execute()
    expect(written).toHaveLength(posts)
  }
})
