import { beforeEach, describe, expect, it } from 'vitest'
import { readDiscussion } from '../../server/modules/forums/show.ts'
import { arrange, pageOf, pageWith } from '../../server/modules/forums/thread.ts'
import { postUrl } from '../../shared/forums.ts'
import { containing, gone, makeScene, queriesOf, refused, wrong } from './scene.ts'

const rows = (...parents: (number | null)[]) => parents.map((parent_id, index) => ({ id: index + 1, parent_id }))

describe('the order of the posts', () => {
  // 1 opens; 2 and 3 answer it; 4 answers 2; 5 answers 3; 6 answers 4.
  const talk = rows(null, 1, 1, 2, 3, 4)
  const shown = (mode: Parameters<typeof arrange>[1]) => pageOf(arrange(talk, mode), 1).map(({ id, depth }) => `${id}@${depth}`)

  it('is flat or by who answers whom', () => {
    expect(shown('flat-oldest')).toEqual(['1@0', '2@1', '3@1', '4@1', '5@1', '6@1'])
    expect(shown('flat-newest')).toEqual(['1@0', '6@1', '5@1', '4@1', '3@1', '2@1'])
    expect(shown('nested')).toEqual(['1@0', '2@1', '4@2', '6@3', '3@1', '5@2'])
    expect(shown('threaded')).toEqual(shown('nested'))
  })

  it('stops going in at the fourth level, and a chain can be long', () => {
    const chain = arrange(rows(null, ...Array.from({ length: 20_000 }, (_, index) => index + 1)), 'nested')
    expect(chain.units).toHaveLength(1)
    expect(chain.units[0]?.map((post) => post.depth).slice(0, 6)).toEqual([1, 2, 3, 4, 4, 4])
  })

  it('puts an answer to a hidden post under the opening post', () => {
    const answers = [
      { id: 1, parent_id: null },
      { id: 9, parent_id: 5 },
    ]
    expect(pageOf(arrange(answers, 'nested'), 1)).toEqual([
      { id: 1, depth: 0 },
      { id: 9, depth: 1 },
    ])
  })

  it('has 25 to a page and finds the page of a post', () => {
    const long = arrange(rows(null, ...Array(30).fill(1)), 'flat-oldest')
    expect(pageOf(long, 2).map((post) => post.id)).toEqual([1, 27, 28, 29, 30, 31])
    expect([pageWith(long, 1), pageWith(long, 26), pageWith(long, 27), pageWith(long, 99)]).toEqual([1, 1, 2, 1])
  })
})

describe('a discussion', () => {
  let s: Awaited<ReturnType<typeof makeScene>>
  let forum: Awaited<ReturnType<(typeof s)['forum']>>
  beforeEach(async () => {
    s = await makeScene()
    forum = await s.forum()
  })

  it('remembers how each person reads, and opens the page of the post in a link', async () => {
    const discussionId = await s.start(s.student, forum)
    const { id } = await s.opening(discussionId)
    let last = 0
    for (let i = 1; i <= 30; i++) last = (await s.make.post({ discussion_id: discussionId, parent_id: id, user_id: s.other.id })).id
    expect(postUrl({ id: 7, discussion_id: 3 })).toBe('/discussions/3?post=7#post-7')
    const api = s.t.as(s.student).forums
    expect(await s.thread(s.student, discussionId)).toMatchObject({ mode: 'nested', page: 1, total: 30 })
    const linked = await s.thread(s.student, discussionId, { post: last })
    expect([linked.page, linked.posts.at(-1)?.id]).toEqual([2, last])
    await api.setMode({ mode: 'flat-newest' })
    expect(await s.thread(s.student, discussionId, { post: last })).toMatchObject({ mode: 'flat-newest', page: 1 })
    expect((await s.thread(s.teacher, discussionId)).mode).toBe('nested')
    await expect(api.setMode({ mode: 'sideways' as never })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    // Nonsense in the address opens the first page.
    expect(await s.thread(s.student, discussionId, { page: 'x', post: 'y' })).toMatchObject({ page: 1 })
    expect(await s.thread(s.student, discussionId, { page: 99 })).toMatchObject({ page: 2 })
  })

  it('leads to its neighbours that this person can open', async () => {
    const ids: Record<string, number> = {}
    for (const [index, title] of ['Old', 'Hidden', 'Here', 'New'].entries()) {
      await s.at(`2026-01-0${index + 1} 09:00`)
      ids[title] = await s.start(s.teacher, forum, { title, display_until: title === 'Hidden' ? '2026-01-02T10:00' : null })
    }
    const { Old = 0, Hidden = 0, Here = 0, New = 0 } = ids
    expect(await s.thread(s.student, Here)).toMatchObject({ newer: { id: New, title: 'New' }, older: { id: Old, title: 'Old' } })
    expect((await s.thread(s.teacher, Here)).older).toEqual({ id: Hidden, title: 'Hidden' })
    expect(await s.thread(s.student, New)).toMatchObject({ newer: null, older: { id: Here } })
  })

  it('needs as many queries for twenty posts as for two', async () => {
    await s.set(forum, { rating_roles: 'all', show_word_count: true })
    const discussionId = await s.start(s.student, forum)
    const { id } = await s.opening(discussionId)
    const more = async () => {
      const post = await s.make.post({ discussion_id: discussionId, parent_id: id, user_id: (await s.make.student(s.course)).id })
      await s.make.postRating({ post_id: post.id })
      await s.make.file({ attachable_type: 'post', attachable_id: post.id })
    }
    const discussion = await s.db.selectFrom('discussions').selectAll().executeTakeFirstOrThrow()
    const count = async () => {
      const place = await s.place(s.teacher, forum)
      return queriesOf(s.as(s.teacher), (ctx) => readDiscussion(ctx, place, discussion, { page: 1 }))
    }
    await more()
    await more()
    const few = await count()
    for (let i = 0; i < 18; i++) await more()
    expect(await count()).toBe(few)
  })

  it('answers with "Re:", under the post that was answered', async () => {
    const discussionId = await s.start(s.student, forum, { title: 'Tides' })
    const first = await s.reply(s.other, discussionId)
    const second = await s.reply(s.teacher, discussionId, { postId: first, subject: 'The Moon' })
    expect((await s.thread(s.student, discussionId)).posts).toMatchObject([
      { heading: 'Tides', depth: 0, opening: true },
      { id: first, heading: 'Re: Tides', depth: 1 },
      { id: second, heading: 'The Moon', depth: 2 },
    ])
    const api = s.t.as(s.student).forums
    expect(await api.replyForm({ discussionId })).toMatchObject({ subject: 'Re: Tides', answered: { heading: 'Tides' }, canBePrivate: false })
    expect(await api.replyForm({ discussionId, postId: first })).toMatchObject({ subject: 'Re: Tides', answered: { id: first } })
    const elsewhere = await s.start(s.student, forum)
    await expect(api.replyForm({ discussionId: elsewhere, postId: first })).rejects.toMatchObject(gone)
    await expect(s.reply(s.student, elsewhere, { postId: first })).rejects.toMatchObject(gone)
    await expect(s.reply(s.student, discussionId, { body: '  ' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  })

  it('has private answers of staff that only the student sees', async () => {
    const discussionId = await s.start(s.other, forum)
    const question = await s.reply(s.student, discussionId, { body: 'May I hand in late?' })
    const lastPost = () => s.db.selectFrom('discussions').select('last_post_at').executeTakeFirstOrThrow()
    const before = await lastPost()
    expect(await s.t.as(s.teacher).forums.replyForm({ discussionId, postId: question })).toMatchObject({ canBePrivate: true })
    const upload = await s.t.http(s.teacher).upload('reasons.txt', 'Because')
    const answer = await s.reply(s.teacher, discussionId, { postId: question, body: 'Yes, until Monday.', privately: true, uploads: [upload] })

    const read = (thread: Awaited<ReturnType<typeof s.thread>>) => thread.posts.find((post) => post.id === answer)
    expect(read(await s.thread(s.student, discussionId))).toMatchObject({ privateTo: 'Priya Shah', can: { reply: false, rate: false } })
    expect(read(await s.thread(s.teacher, discussionId))).toMatchObject({ privateTo: 'Priya Shah', can: { reply: false, replyPrivately: false } })
    expect(JSON.stringify([await s.thread(s.other, discussionId), await s.board(s.other, forum)])).not.toMatch(/Monday|reasons/)
    expect((await s.board(s.student, forum)).discussions).toMatchObject([{ replies: 1, last: { id: question } }])
    expect(await lastPost()).toEqual(before)

    const file = await s.db.selectFrom('files').select('id').executeTakeFirstOrThrow()
    const codes = []
    for (const user of [s.student, s.teacher, s.other]) codes.push((await s.t.http(user).get(`/files/${file.id}`)).statusCode)
    expect(codes).toEqual([200, 200, 404])

    await expect(s.reply(s.student, discussionId, { postId: answer })).rejects.toMatchObject(refused)
    await expect(s.reply(s.teacher, discussionId, { postId: answer })).rejects.toMatchObject(refused)
    await expect(s.reply(s.other, discussionId, { postId: answer })).rejects.toMatchObject(gone)

    // Only staff can, and only to a student.
    const open = await s.reply(s.other, discussionId, { postId: question, body: 'Not private', privately: true })
    const toStaff = await s.reply(s.teacher, discussionId, { postId: await s.reply(s.teacher, discussionId), privately: true })
    for (const id of [open, toStaff]) {
      expect((await s.thread(s.student, discussionId)).posts.find((post) => post.id === id)).toMatchObject({ privateTo: null })
    }
  })

  it('takes files within the limits of the forum', async () => {
    await s.set(forum, { max_attachments: 2, max_attachment_kb: 10 })
    const send = (name: string, size = 5) => s.t.http(s.student).upload(name, 'x'.repeat(size))
    const uploads = [await send('a.txt'), await send('b.txt'), await send('c.txt')]
    await expect(s.start(s.student, forum, { uploads })).rejects.toMatchObject(wrong({ uploads: containing('2') }))
    await expect(s.start(s.student, forum, { uploads: [await send('large.txt', 11 * 1024)] })).rejects.toMatchObject(wrong({ uploads: containing('10 KB') }))
    await expect(s.start(s.student, forum, { uploads: [await send('run.exe')] })).rejects.toMatchObject(wrong({ uploads: containing('not an allowed type') }))
    expect(await s.db.selectFrom('discussions').select('id').execute()).toEqual([])

    const discussionId = await s.start(s.student, forum, { uploads: uploads.slice(0, 1) })
    const { id: postId } = await s.opening(discussionId)
    const api = s.t.as(s.student).forums
    const change = (more: string[]) => api.edit({ discussionId, postId, subject: 'A question', body: 'Who can help?', uploads: more })
    await expect(change([await send('d.txt'), await send('e.txt')])).rejects.toMatchObject(wrong({ uploads: containing('2') }))
    await change([await send('d.txt')])
    const files = async () => (await s.thread(s.student, discussionId)).posts.flatMap((post) => (post.removed ? [] : post.files))
    expect((await files()).map((file) => file.name)).toEqual(['a.txt', 'd.txt'])
    const fileId = (await files())[0]?.id ?? 0
    await expect(s.t.as(s.other).forums.removeFile({ discussionId, postId, fileId })).rejects.toMatchObject(refused)
    const otherPost = await s.reply(s.student, discussionId)
    await expect(api.removeFile({ discussionId, postId: otherPost, fileId })).rejects.toMatchObject(gone)
    await api.removeFile({ discussionId, postId, fileId })
    expect((await files()).map((file) => file.name)).toEqual(['d.txt'])
    await s.set(forum, { max_attachments: 0 })
    await expect(change([await send('f.txt')])).rejects.toMatchObject(wrong({ uploads: containing('Files cannot') }))
  })

  it('can be changed by its author for a while and by staff at any time, which the page says', async () => {
    const discussionId = await s.start(s.student, forum, { title: 'Typo', body: 'Helo' })
    const { id: postId } = await s.opening(discussionId)
    const change = (user: typeof s.student, body: string, subject = 'Typo') => s.t.as(user).forums.edit({ discussionId, postId, subject, body })
    const post = async () => (await s.thread(s.other, discussionId)).posts[0]
    const logged = () => s.db.selectFrom('audit_events').select(['subject_type', 'subject_id', 'user_id']).where('name', '=', 'post.updated').execute()

    await change(s.student, 'Helo')
    expect(await post()).toMatchObject({ edited_at: null })
    await change(s.student, 'Hello', 'No typo')
    expect(await post()).toMatchObject({ body: 'Hello', heading: 'No typo', edited_at: expect.any(Date), editor: null })
    expect((await s.board(s.other, forum)).discussions[0]?.title).toBe('No typo')
    await expect(change(s.other, 'Mine')).rejects.toMatchObject(refused)
    await expect(change(s.student, 'x', 'y'.repeat(201))).rejects.toMatchObject(wrong({ subject: containing('200') }))
    expect(await logged()).toEqual([])

    await s.at(new Date(Date.now() + 31 * 60_000))
    await expect(change(s.student, 'Too late')).rejects.toMatchObject(refused)
    expect((await s.thread(s.student, discussionId)).posts[0]).toMatchObject({ can: { update: false, delete: false, reply: true } })
    await change(s.teacher, 'Hello!', 'No typo')
    expect(await post()).toMatchObject({ body: 'Hello!', editor: 'Tomas Reyes' })
    expect(await logged()).toEqual([{ subject_type: 'post', subject_id: postId, user_id: s.teacher.id }])
  })

  it('keeps the place of a removed post, without its text', async () => {
    const discussionId = await s.start(s.student, forum)
    const postId = await s.reply(s.other, discussionId, { body: 'Something rude' })
    const child = await s.reply(s.student, discussionId, { postId })
    const teacher = s.t.as(s.teacher).forums
    await expect(teacher.removePost({ discussionId, postId: (await s.opening(discussionId)).id })).rejects.toMatchObject(refused)
    await expect(s.t.as(s.student).forums.removePost({ discussionId, postId })).rejects.toMatchObject(refused)
    await teacher.removePost({ discussionId, postId })

    const thread = await s.thread(s.teacher, discussionId)
    expect(thread.posts).toMatchObject([{ depth: 0 }, { id: postId, depth: 1, removed: true }, { id: child, depth: 2, removed: false }])
    expect(JSON.stringify(thread)).not.toMatch(/rude|Omar/)
    expect((await s.board(s.student, forum)).discussions[0]).toMatchObject({ replies: 1, last: { id: child } })
    await expect(s.reply(s.student, discussionId, { postId })).rejects.toMatchObject(gone)
    expect(await s.db.selectFrom('audit_events').select(['course_id', 'data']).where('name', '=', 'post.removed').execute()).toMatchObject([
      { course_id: s.course.id, data: { discussion_id: discussionId } },
    ])

    await teacher.remove({ discussionId })
    await expect(s.thread(s.teacher, discussionId)).rejects.toMatchObject(gone)
    expect((await s.board(s.teacher, forum)).total).toBe(0)
  })

  it('locks by hand or after quiet days, and staff can still answer', async () => {
    await s.set(forum, { lock_after_days: 7 })
    await s.at('2026-01-01 09:00')
    const discussionId = await s.start(s.student, forum)
    await s.at('2026-01-07 09:00')
    expect(await s.thread(s.student, discussionId)).toMatchObject({ locked: false, canReply: true })
    await s.at('2026-01-09 09:00')
    expect(await s.thread(s.student, discussionId)).toMatchObject({ locked: true, canReply: false })
    expect((await s.board(s.student, forum)).discussions[0]?.locked).toBe(true)
    await expect(s.reply(s.student, discussionId)).rejects.toMatchObject(refused)

    const teacher = s.t.as(s.teacher).forums
    await teacher.lock({ discussionId, on: false })
    await s.reply(s.student, discussionId)
    await teacher.lock({ discussionId, on: true })
    await expect(s.reply(s.student, discussionId)).rejects.toMatchObject(refused)
    expect(await s.thread(s.teacher, discussionId)).toMatchObject({ locked: true, canReply: true })
    await s.reply(s.teacher, discussionId)
  })

  it('moves to another forum of the same course', async () => {
    const elsewhere = await s.forum({}, { title: 'Off topic' })
    const discussionId = await s.start(s.student, forum)
    const api = s.t.as(s.teacher).forums
    expect((await s.thread(s.teacher, discussionId)).otherForums).toEqual([{ id: elsewhere.id, title: 'Off topic' }])
    expect((await s.thread(s.student, discussionId)).otherForums).toEqual([])
    const foreign = await s.make.forum({ course_id: (await s.make.course()).id })
    const page = await s.make.page({ course_id: s.course.id })
    for (const { id } of [foreign, page, forum]) await expect(api.move({ discussionId, activityId: id })).rejects.toMatchObject(gone)
    await api.move({ discussionId, activityId: elsewhere.id })
    expect([(await s.board(s.student, forum)).total, (await s.board(s.student, elsewhere)).total]).toEqual([0, 1])
    expect(await s.db.selectFrom('audit_events').select('data').where('name', '=', 'discussion.moved').execute()).toEqual([{ data: { from: forum.id, to: elsewhere.id } }])

    const each = await s.forum({ type: 'eachuser' })
    await s.start(s.student, each)
    await expect(api.move({ discussionId, activityId: each.id })).rejects.toMatchObject(
      wrong({ forum: 'Priya Shah already has a discussion there, and each person can have one.' }),
    )
  })

  it('keeps its group only where that group is used', async () => {
    const owls = await s.make.groupOf(s.course, [s.student], { name: 'Owls' })
    const foxes = await s.make.groupOf(s.course, [], { name: 'Foxes' })
    const grouping = await s.make.grouping({ course_id: s.course.id })
    await s.make.groupingGroup({ grouping_id: grouping.id, group_id: foxes.id })
    const grouped = await s.forum({}, { group_mode: 'separate' })
    const narrow = await s.forum({}, { group_mode: 'separate', grouping_id: grouping.id })
    const discussionId = await s.start(s.student, grouped, { group_id: owls.id })
    const api = s.t.as(s.teacher).forums
    await expect(api.move({ discussionId, activityId: narrow.id })).rejects.toMatchObject(wrong({ forum: 'That forum does not use the group of this discussion.' }))
    await api.move({ discussionId, activityId: forum.id })
    expect(await s.db.selectFrom('discussions').select('group_id').executeTakeFirstOrThrow()).toEqual({ group_id: null })
    await s.thread(s.other, discussionId)
  })

  it('stops who posts too much, for some days', async () => {
    await s.set(forum, { block_period_days: 1, block_threshold: 3, warn_threshold: 2 })
    const discussionId = await s.start(s.student, forum)
    const api = s.t.as(s.student).forums
    expect((await api.replyForm({ discussionId })).allowance).toMatchObject({ posted: 1, limit: 3, warn: false, blocked: false })
    await s.t.as(s.teacher).forums.removePost({ discussionId, postId: await s.reply(s.student, discussionId) })
    expect((await api.replyForm({ discussionId })).allowance).toMatchObject({ posted: 2, warn: true, blocked: false })
    await s.reply(s.student, discussionId)
    const stopped = wrong({ body: 'You have reached the limit of 3 posts for now. Try again later.' })
    await expect(s.reply(s.student, discussionId)).rejects.toMatchObject(stopped)
    await expect(s.start(s.student, forum)).rejects.toMatchObject(stopped)
    expect((await api.startForm({ activityId: forum.id })).allowance).toMatchObject({ blocked: true })
    expect((await s.t.as(s.teacher).forums.startForm({ activityId: forum.id })).allowance).toBeNull()
    for (let i = 0; i < 4; i++) await s.reply(s.teacher, discussionId)
    await s.at(new Date(Date.now() + 2 * 86_400_000))
    await s.reply(s.student, discussionId)
  })

  it('can be read but not written in when the forum is closed', async () => {
    const discussionId = await s.start(s.student, forum)
    const closed = { closes_at: new Date(Date.now() - 1000) }
    await s.db.updateTable('activities').set(closed).where('id', '=', forum.id).execute()
    const thread = await s.thread(s.student, discussionId)
    expect([thread.canReply, thread.posts[0]]).toMatchObject([false, { can: { update: false, delete: false, reply: false, rate: false } }])
    await expect(s.reply(s.student, discussionId)).rejects.toMatchObject(refused)
    await expect(s.start(s.student, forum)).rejects.toMatchObject(refused)
    await s.reply(s.teacher, discussionId)
  })

  it('counts words, not signs', async () => {
    await s.set(forum, { show_word_count: true })
    const discussionId = await s.start(s.student, forum, { body: "It's **one**, two – and [three](https://example.com/four)." })
    expect((await s.thread(s.student, discussionId)).posts).toMatchObject([{ words: 5 }])
    await s.set(forum, { show_word_count: false })
    expect((await s.thread(s.student, discussionId)).posts).toMatchObject([{ words: null }])
  })
})
