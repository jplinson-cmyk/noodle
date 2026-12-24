import { beforeEach, describe, expect, it } from 'vitest'
import { deleteGroup } from '../../server/core/groups.ts'
import { readBoard } from '../../server/modules/forums/board.ts'
import { prune, unreadIn } from '../../server/modules/forums/tracking.ts'
import { gone, makeScene, queriesOf, refused, wrong } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})

/** Three discussions, each in its own minute. */
async function three() {
  const forum = await s.forum()
  await s.at('2026-01-05 09:00')
  const alpha = await s.start(s.student, forum, { title: 'Alpha' })
  await s.at('2026-01-05 09:01')
  const bravo = await s.start(s.other, forum, { title: 'Bravo' })
  await s.at('2026-01-05 09:02')
  const charlie = await s.start(s.teacher, forum, { title: 'Charlie' })
  await s.at('2026-01-05 09:03')
  await s.reply(s.other, alpha)
  await s.reply(s.teacher, alpha)
  await s.at('2026-01-05 09:10')
  return { forum, alpha, bravo, charlie }
}
const titles = (board: { discussions: { title: string }[] }) => board.discussions.map((one) => one.title)

describe('the list of discussions', () => {
  it('is in the order of the last post, or as chosen, with what is pinned and starred first', async () => {
    const { forum, bravo, charlie } = await three()
    const board = await s.board(s.student, forum)
    expect(titles(board)).toEqual(['Alpha', 'Charlie', 'Bravo'])
    expect(board).toMatchObject({ total: 3, page: 1, kind: 'general', staff: false, create: true, single: null, otherForums: [], hasUnread: true })
    expect(board.discussions[0]).toMatchObject({ replies: 2, unread: 2, starter: { name: 'Priya Shah' }, last: { by: { name: 'Tomas Reyes' } }, hidden: false, locked: false })

    expect(titles(await s.board(s.student, forum, { sort: 'title', dir: 'asc' }))).toEqual(['Alpha', 'Bravo', 'Charlie'])
    expect(titles(await s.board(s.student, forum, { sort: 'starter', dir: 'desc' }))).toEqual(['Charlie', 'Alpha', 'Bravo'])
    expect(titles(await s.board(s.student, forum, { sort: 'replies', dir: 'asc' }))).toEqual(['Charlie', 'Bravo', 'Alpha'])
    // What somebody typed into the address does no harm.
    expect(titles(await s.board(s.student, forum, { sort: 'password', dir: 'up', page: -3, group: 'x' }))).toEqual(['Alpha', 'Charlie', 'Bravo'])
    expect(await s.board(s.student, forum, { page: 9 })).toMatchObject({ page: 1, total: 3 })

    await s.t.as(s.student).forums.star({ discussionId: bravo, on: true })
    await s.t.as(s.student).forums.star({ discussionId: bravo, on: true })
    expect(titles(await s.board(s.student, forum))).toEqual(['Bravo', 'Alpha', 'Charlie'])
    expect(titles(await s.board(s.other, forum))).toEqual(['Alpha', 'Charlie', 'Bravo'])
    await s.t.as(s.teacher).forums.pin({ discussionId: charlie, on: true })
    expect(titles(await s.board(s.student, forum))).toEqual(['Charlie', 'Bravo', 'Alpha'])
    await s.t.as(s.student).forums.star({ discussionId: bravo, on: false })
    await s.t.as(s.teacher).forums.pin({ discussionId: charlie, on: false })
    expect(titles(await s.board(s.student, forum))).toEqual(['Alpha', 'Charlie', 'Bravo'])
  })

  it('has pages of 25', async () => {
    const forum = await s.forum()
    for (let number = 1; number <= 26; number++) await s.make.discussion({ activity_id: forum.id, title: `Topic ${number}`, last_post_at: new Date(2026, 0, number) })
    expect((await s.board(s.student, forum)).discussions).toHaveLength(25)
    expect(await s.board(s.student, forum, { page: 2 })).toMatchObject({ total: 26, discussions: [{ title: 'Topic 1' }] })
  })

  it('needs as many queries for ten discussions as for one', async () => {
    const forum = await s.forum({ type: 'blog', lock_after_days: 7, rating_roles: 'all' })
    const more = async () => {
      const discussion = await s.make.discussion({ activity_id: forum.id, user_id: s.teacher.id })
      const post = await s.make.post({ discussion_id: discussion.id, user_id: s.teacher.id })
      await s.make.post({ discussion_id: discussion.id, parent_id: post.id })
      await s.make.file({ attachable_type: 'post', attachable_id: post.id })
    }
    const count = async () => {
      const place = await s.place(s.student, forum)
      return queriesOf(s.as(s.student), (ctx) => readBoard(ctx, place, { sort: 'last', dir: 'desc', page: 1 }))
    }
    await more()
    const one = await count()
    for (let i = 0; i < 9; i++) await more()
    expect(await count()).toBe(one)
  })
})

describe('reading marks', () => {
  it('fall only on the posts that were on screen', async () => {
    const forum = await s.forum()
    const discussionId = await s.start(s.teacher, forum)
    const parent = await s.opening(discussionId)
    for (let i = 1; i <= 30; i++) await s.make.post({ discussion_id: discussionId, parent_id: parent.id, user_id: s.other.id, body: `Reply ${i}` })
    const api = s.t.as(s.student).forums
    const unread = async () => (await s.board(s.student, forum)).discussions[0]?.unread
    expect(await unread()).toBe(31)

    await api.setMode({ mode: 'flat-newest' })
    const page = await s.thread(s.student, discussionId)
    expect(page.posts.map((post) => !post.removed && post.isNew)).toEqual(Array(26).fill(true))
    expect(await unread()).toBe(31)
    const postIds = page.posts.map((post) => post.id)
    // Two windows at once.
    await Promise.all([1, 2].map(() => api.seen({ discussionId, postIds })))
    expect(await unread()).toBe(5)
    expect((await s.thread(s.student, discussionId)).posts.some((post) => !post.removed && post.isNew)).toBe(false)

    // Writing is not reading.
    await s.reply(s.student, discussionId)
    expect(await unread()).toBe(5)
    await api.markRead({ discussionId })
    expect([await unread(), (await s.board(s.student, forum)).hasUnread]).toEqual([0, false])
    expect((await s.board(s.other, forum)).discussions[0]?.unread).toBe(2)
  })

  it('are made for a whole forum at once, and never for another discussion', async () => {
    const { forum, alpha, bravo } = await three()
    const post = await s.opening(bravo)
    await s.t.as(s.student).forums.seen({ discussionId: alpha, postIds: [post.id] })
    expect((await s.board(s.student, forum)).discussions.map((one) => one.unread)).toEqual([2, 1, 1])
    await s.t.as(s.student).forums.markAllRead({ activityId: forum.id })
    expect((await s.board(s.student, forum)).discussions.map((one) => one.unread)).toEqual([0, 0, 0])
  })

  it('stop when the forum, the person or the settings say so', async () => {
    const { forum, alpha } = await three()
    const api = s.t.as(s.student).forums
    const marks = async () => (await s.db.selectFrom('post_reads').select('post_id').execute()).length

    await api.track({ activityId: forum.id, on: false })
    expect(await s.board(s.student, forum)).toMatchObject({ canTrack: true, tracks: false, hasUnread: false })
    await api.markRead({ discussionId: alpha })
    await api.markAllRead({ activityId: forum.id })
    expect(await marks()).toBe(0)
    await api.track({ activityId: forum.id, on: true })
    expect((await s.board(s.student, forum)).hasUnread).toBe(true)

    await api.savePreferences({ digest: 'none', subscribe: true, track: false })
    expect(await s.board(s.student, forum)).toMatchObject({ canTrack: false, tracks: false, hasUnread: false })
    await api.savePreferences({ digest: 'none', subscribe: true, track: true })
    await s.set(forum, { read_tracking: 'off' })
    expect(await s.board(s.student, forum)).toMatchObject({ canTrack: false, tracks: false, hasUnread: false })
  })

  it('count for several forums at once, without what is hidden', async () => {
    const forum = await s.forum()
    const discussionId = await s.start(s.teacher, forum)
    const mine = await s.reply(s.other, discussionId)
    await s.reply(s.other, discussionId)
    await s.reply(s.teacher, discussionId, { privately: true, postId: mine })
    await s.t.as(s.teacher).forums.removePost({ discussionId, postId: await s.reply(s.other, discussionId) })
    await s.start(s.teacher, forum, { title: 'Next month', display_from: '2030-01-01T10:00' })
    const questions = await s.forum({ type: 'qanda' })
    await s.reply(s.other, await s.start(s.teacher, questions))
    const quiet = await s.forum({ read_tracking: 'off' })
    await s.start(s.teacher, quiet)
    expect([...(await unreadIn(s.as(s.student), [forum, questions, quiet]))].sort(([a], [b]) => a - b)).toEqual([
      [forum.id, 3],
      [questions.id, 1],
    ])
  })

  it('are thrown away once a post is two weeks old', async () => {
    const forum = await s.forum()
    const discussionId = await s.start(s.teacher, forum)
    await s.t.as(s.student).forums.markRead({ discussionId })
    const marks = async () => (await s.db.selectFrom('post_reads').select('post_id').execute()).length
    await prune(s.t.ctx)
    expect(await marks()).toBe(1)
    await s.at(new Date(Date.now() + 15 * 86_400_000))
    await s.t.jobs.run('old-read-marks')
    expect(await marks()).toBe(0)
    // An old post counts as read.
    expect((await s.board(s.student, forum)).hasUnread).toBe(false)
  })
})

describe('in separate groups', () => {
  it('people see their own discussions and those for everyone, and staff choose', async () => {
    const forum = await s.forum({}, { group_mode: 'separate' })
    const owls = await s.make.groupOf(s.course, [s.student], { name: 'Owls' })
    const foxes = await s.make.groupOf(s.course, [s.other], { name: 'Foxes' })
    const third = await s.make.student(s.course)

    const everyone = await s.start(s.teacher, forum, { title: 'For all' })
    await expect(s.start(s.student, forum)).rejects.toMatchObject(wrong({ group_id: 'Choose a group.' }))
    await expect(s.start(s.student, forum, { group_id: foxes.id })).rejects.toMatchObject(wrong({ group_id: 'Choose a group.' }))
    const mine = await s.start(s.student, forum, { title: 'For owls', group_id: owls.id })
    const theirs = await s.start(s.other, forum, { title: 'For foxes', group_id: foxes.id })
    await expect(s.start(third, forum)).rejects.toMatchObject(refused)
    expect(await s.board(third, forum)).toMatchObject({ create: false, createRefusal: expect.stringContaining('not in a group'), menu: { groups: [], everyone: false } })

    expect(titles(await s.board(s.student, forum)).sort()).toEqual(['For all', 'For owls'])
    await expect(s.thread(s.student, theirs)).rejects.toMatchObject(gone)
    await s.thread(s.student, everyone)
    // Another group in the address is left out.
    expect(await s.board(s.student, forum, { group: foxes.id })).toMatchObject({ group: null, total: 2 })

    const all = await s.board(s.teacher, forum)
    expect([all.total, all.menu]).toEqual([3, { mode: 'separate', everyone: true, groups: expect.arrayContaining([{ id: owls.id, name: 'Owls' }]) }])
    expect(titles(await s.board(s.teacher, forum, { group: String(foxes.id) })).sort()).toEqual(['For all', 'For foxes'])
    expect((await s.t.as(s.teacher).forums.startForm({ activityId: forum.id })).groups).toHaveLength(2)
    expect((await s.t.as(s.student).forums.startForm({ activityId: forum.id })).groups).toEqual([{ id: owls.id, name: 'Owls' }])
    await expect(s.t.as(s.other).forums.follow({ discussionId: mine, on: true })).rejects.toMatchObject(gone)
  })

  it('keep a group from being deleted while a discussion of it is there', async () => {
    const forum = await s.forum({}, { group_mode: 'separate' })
    const owls = await s.make.groupOf(s.course, [s.student], { name: 'Owls' })
    const discussionId = await s.start(s.student, forum, { group_id: owls.id })
    expect(await deleteGroup(s.as(s.teacher), owls)).toBe(false)
    await expect(s.thread(s.other, discussionId)).rejects.toMatchObject(gone)
    await s.t.as(s.teacher).forums.remove({ discussionId })
    expect(await deleteGroup(s.as(s.teacher), owls)).toBe(true)
    await expect(s.thread(s.other, discussionId)).rejects.toMatchObject(gone)
  })

  it('that are visible, all can read and only members start', async () => {
    const forum = await s.forum({}, { group_mode: 'visible' })
    const owls = await s.make.groupOf(s.course, [s.student], { name: 'Owls' })
    const discussionId = await s.start(s.student, forum, { group_id: owls.id })
    await s.thread(s.other, discussionId)
    expect(await s.board(s.other, forum)).toMatchObject({ create: false, total: 1, menu: { everyone: true } })
    await expect(s.start(s.other, forum)).rejects.toMatchObject(refused)
  })
})

it('hides a discussion outside its dates from students, and shows it to staff and to who wrote it', async () => {
  const forum = await s.forum()
  await s.at('2026-01-05 09:00')
  const later = await s.start(s.teacher, forum, { title: 'Later', display_from: '2026-01-06T09:00' })
  const over = await s.start(s.teacher, forum, { title: 'Over', display_until: '2026-01-05T09:30' })
  // Fields of the form that are for staff do nothing for a student.
  const own = await s.start(s.student, forum, { title: 'Own', display_from: '2026-01-06T09:00', is_pinned: true })
  await s.at('2026-01-05 10:00')
  expect((await s.board(s.other, forum)).discussions).toMatchObject([{ id: own, pinned: false, hidden: false }])
  for (const discussionId of [later, over]) await expect(s.thread(s.student, discussionId)).rejects.toMatchObject(gone)
  expect([...(await unreadIn(s.as(s.other), [forum]))]).toEqual([[forum.id, 1]])
  expect((await s.board(s.teacher, forum)).discussions.map((one) => [one.title, one.hidden]).sort()).toEqual([
    ['Later', true],
    ['Over', true],
    ['Own', false],
  ])
  expect(await s.thread(s.teacher, later)).toMatchObject({ hidden: true, canReply: true })
  await s.at('2026-01-06 09:00')
  await s.thread(s.other, later)
})
