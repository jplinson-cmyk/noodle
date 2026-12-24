import { beforeEach, describe, expect, it } from 'vitest'
import { record, updateItem } from '../../server/core/gradebook.ts'
import { containing, gone, makeScene, refused, wrong } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})
const postOf = (thread: Awaited<ReturnType<typeof s.thread>>, id: number) => {
  const post = thread.posts.find((one) => one.id === id)
  if (!post || post.removed) throw new Error('This post is not on the page.')
  return post
}

describe('ratings', () => {
  it('make the mark of who wrote the posts, and follow every change', async () => {
    const forum = await s.forum({ rating_roles: 'all', rating_aggregate: 'average', rating_max: 10 })
    const discussionId = await s.start(s.student, forum)
    const { id: first } = await s.opening(discussionId)
    const second = await s.reply(s.student, discussionId)
    const rate = (user: typeof s.student, postId: number, rating: number | null) => s.t.as(user).forums.rate({ discussionId, postId, rating })

    await rate(s.teacher, first, 9)
    await rate(s.other, first, 4)
    expect(await s.mark(forum, s.student)).toBe(6.5)
    await rate(s.teacher, first, 8)
    await rate(s.other, first, null)
    expect(await s.mark(forum, s.student)).toBe(8)
    await rate(s.teacher, second, 5)
    expect(await s.mark(forum, s.student)).toBe(6.5)
    await s.t.as(s.teacher).forums.removePost({ discussionId, postId: second })
    expect(await s.mark(forum, s.student)).toBe(8)
    await rate(s.teacher, first, null)
    expect(await s.mark(forum, s.student)).toBeNull()

    await expect(rate(s.teacher, first, 11)).rejects.toMatchObject(wrong({ rating: 'Choose a rating from 0 to 10.' }))
    await expect(rate(s.student, first, 10)).rejects.toMatchObject(refused)
  })

  it.each([
    ['average', 5.33],
    ['count', 3],
    ['maximum', 8],
    ['minimum', 3],
    ['sum', 10],
  ] as const)('can be the %s', async (rating_aggregate, mark) => {
    const forum = await s.forum({ rating_roles: 'all', rating_aggregate, rating_max: 10 })
    const discussionId = await s.start(s.student, forum)
    const { id: postId } = await s.opening(discussionId)
    const raters = [s.teacher, s.other, await s.make.student(s.course)]
    // Three people at the same moment: the last one to finish knows all three.
    await Promise.all(raters.map((user, index) => s.t.as(user).forums.rate({ discussionId, postId, rating: [8, 5, 3][index] ?? 0 })))
    expect(await s.mark(forum, s.student)).toBe(mark)
    // The mark is for staff and for who wrote the post, and everyone sees their own choice.
    expect(postOf(await s.thread(s.student, discussionId), postId)).toMatchObject({ rated: { mark, count: 3 }, ownRating: null, can: { rate: false } })
    expect(postOf(await s.thread(s.teacher, discussionId), postId)).toMatchObject({ rated: { mark, count: 3 }, ownRating: 8 })
    expect(postOf(await s.thread(s.other, discussionId), postId)).toMatchObject({ rated: null, ownRating: 5 })
  })

  it('are counted again when the teacher changes how, or takes back a typed mark', async () => {
    const forum = await s.forum({ rating_roles: 'all', rating_aggregate: 'average', rating_max: 10 })
    const discussionId = await s.start(s.student, forum)
    const { id: postId } = await s.opening(discussionId)
    await s.t.as(s.teacher).forums.rate({ discussionId, postId, rating: 9 })
    await s.t.as(s.other).forums.rate({ discussionId, postId, rating: 5 })
    await s.change(forum, { rating_aggregate: 'maximum' })
    expect(await s.mark(forum, s.student)).toBe(9)
    // The ratings stay as they were given, and the mark never passes the new maximum.
    await s.change(forum, { rating_max: 6 })
    expect(await s.mark(forum, s.student)).toBe(6)

    // While there are no ratings nobody counts, so turning them on again does.
    await s.change(forum, { rating_roles: 'none' })
    await s.db.updateTable('post_ratings').set({ rating: 2 }).execute()
    await s.change(forum, { rating_roles: 'all' })
    expect(await s.mark(forum, s.student)).toBe(2)

    const type = async (points: number | null) => record(s.as(s.teacher), await s.item(forum), s.student.id, points, { markerId: s.teacher.id })
    await type(4)
    expect(await s.mark(forum, s.student)).toBe(4)
    await type(null)
    expect(await s.mark(forum, s.student)).toBe(2)
  })

  it('stop at the maximum of the gradebook when that is lower', async () => {
    const forum = await s.forum({ rating_roles: 'all', rating_max: 10 })
    const discussionId = await s.start(s.student, forum)
    await updateItem(s.as(s.teacher), await s.item(forum), { max_points: 8 })
    await s.t.as(s.teacher).forums.rate({ discussionId, postId: (await s.opening(discussionId)).id, rating: 9 })
    expect(await s.mark(forum, s.student)).toBe(8)
  })

  it('are given only by who may, in the time for it', async () => {
    const forum = await s.forum({ rating_roles: 'staff', rating_max: 5 })
    const discussionId = await s.start(s.student, forum)
    const { id: postId } = await s.opening(discussionId)
    const rate = (user: typeof s.student) => s.t.as(user).forums.rate({ discussionId, postId, rating: 3 })
    const allowed = async (user: typeof s.student) => postOf(await s.thread(user, discussionId), postId).can.rate
    await expect(rate(s.other)).rejects.toMatchObject(refused)
    await rate(s.teacher)
    expect([await allowed(s.other), await allowed(s.teacher)]).toEqual([false, true])

    await s.set(forum, { rating_roles: 'all', rating_from: new Date(Date.now() + 3_600_000) })
    await expect(rate(s.other)).rejects.toMatchObject(refused)
    await expect(rate(s.teacher)).rejects.toMatchObject(refused)
    expect(await allowed(s.teacher)).toBe(false)
    await s.set(forum, { rating_from: null, rating_to: new Date(Date.now() - 1000) })
    await expect(rate(s.teacher)).rejects.toMatchObject(refused)
    await s.set(forum, { rating_to: null })
    await rate(s.other)
    await s.set(forum, { rating_roles: 'none' })
    await expect(rate(s.teacher)).rejects.toMatchObject(refused)
  })

  it('stay hidden from the author when the mark is hidden', async () => {
    const forum = await s.forum({ rating_roles: 'staff', rating_max: 5 })
    const discussionId = await s.start(s.student, forum)
    const { id: postId } = await s.opening(discussionId)
    await s.t.as(s.teacher).forums.rate({ discussionId, postId, rating: 4 })
    expect(postOf(await s.thread(s.student, discussionId), postId).rated).toEqual({ mark: 4, count: 1 })
    await s.db.updateTable('grade_items').set({ is_visible: false }).where('activity_id', '=', forum.id).execute()
    expect(postOf(await s.thread(s.student, discussionId), postId).rated).toBeNull()
  })

  it('go with the discussion that moves', async () => {
    const forum = await s.forum({ rating_roles: 'staff', rating_max: 10 })
    const elsewhere = await s.forum({ rating_roles: 'staff', rating_max: 10 })
    const discussionId = await s.start(s.student, forum)
    await s.t.as(s.teacher).forums.rate({ discussionId, postId: (await s.opening(discussionId)).id, rating: 7 })
    await s.t.as(s.teacher).forums.move({ discussionId, activityId: elsewhere.id })
    expect([await s.mark(forum, s.student), await s.mark(elsewhere, s.student)]).toEqual([null, 7])
    await s.t.as(s.teacher).forums.remove({ discussionId })
    expect(await s.mark(elsewhere, s.student)).toBeNull()
  })
})

describe('one mark for the whole forum', () => {
  it('is typed next to everything the student wrote', async () => {
    const forum = await s.forum({ grade_type: 'value', grade_max: 20, pass_points: 12.5 })
    expect(await s.item(forum)).toMatchObject({ max_points: 20, pass_points: 12.5 })
    const discussionId = await s.start(s.student, forum, { title: 'Tides', body: 'Why twice a day?' })
    await s.reply(s.student, discussionId, { body: 'Found it.' })
    const removed = await s.reply(s.student, discussionId, { body: 'Oops' })
    await s.t.as(s.teacher).forums.removePost({ discussionId, postId: removed })

    const api = s.t.as(s.teacher).forums
    const page = await api.grading({ activityId: forum.id })
    expect(page).toMatchObject({ total: 2, max: 20, words: null })
    expect(page.students.map((student) => [student.name, student.posts.map((post) => post.body), student.points])).toEqual([
      ['Omar Haddad', [], null],
      ['Priya Shah', ['Why twice a day?', 'Found it.'], null],
    ])

    const grade = (userId: number, points: number | null, feedback = '') => api.grade({ activityId: forum.id, userId, points, feedback })
    await expect(grade(s.student.id, 21)).rejects.toMatchObject(wrong({ points: containing('20') }))
    expect(await grade(s.student.id, 15, 'Good questions.')).toEqual({ name: 'Priya Shah' })
    expect(await s.mark(forum, s.student)).toBe(15)
    expect((await api.grading({ activityId: forum.id })).students[1]).toMatchObject({ points: 15, feedback: 'Good questions.' })
    await grade(s.student.id, null)
    expect(await s.mark(forum, s.student)).toBeNull()

    for (const somebody of [s.teacher, await s.make.user()]) await expect(grade(somebody.id, 10)).rejects.toMatchObject(gone)
    await expect(s.t.as(s.student).forums.grading({ activityId: forum.id })).rejects.toMatchObject(refused)
    await expect(s.t.as(s.student).forums.grade({ activityId: forum.id, userId: s.student.id, points: 20, feedback: '' })).rejects.toMatchObject(refused)
  })

  it('can be a word of a scale', async () => {
    const scale = await s.make.scale({ course_id: s.course.id, words: ['Poor', 'Fair', 'Great'] })
    const foreign = await s.make.scale({ course_id: (await s.make.course()).id })
    await expect(s.forum({ grade_type: 'scale', scale_id: foreign.id })).rejects.toMatchObject(wrong({ 'settings.scale_id': containing('') }))
    const forum = await s.forum({ grade_type: 'scale', scale_id: scale.id })
    const api = s.t.as(s.teacher).forums
    expect((await api.scales({ courseId: s.course.id })).map((one) => one.id)).toEqual([scale.id])
    expect(await api.grading({ activityId: forum.id })).toMatchObject({ words: ['Poor', 'Fair', 'Great'] })
    await expect(api.grade({ activityId: forum.id, userId: s.student.id, points: 4, feedback: '' })).rejects.toMatchObject(wrong({ points: containing('') }))
    await api.grade({ activityId: forum.id, userId: s.student.id, points: 3, feedback: '' })
    // The marks that are there would lose their meaning.
    await expect(s.change(forum, { grade_type: 'value', grade_max: 10 })).rejects.toMatchObject(wrong({ 'settings.grade_type': containing('') }))
    expect((await api.grading({ activityId: forum.id })).students[1]?.points).toBe(3)
  })

  it('is not there without a mark, or with ratings', async () => {
    const api = s.t.as(s.teacher).forums
    const tabs = async (forum: { id: number }, user = s.teacher) => (await s.t.as(user).core.activity({ activityId: forum.id })).tabs.map((tab) => tab.label)
    for (const forum of [await s.forum(), await s.forum({ rating_roles: 'staff' })]) {
      await expect(api.grading({ activityId: forum.id })).rejects.toMatchObject(gone)
      await expect(api.grade({ activityId: forum.id, userId: s.student.id, points: 1, feedback: '' })).rejects.toMatchObject(gone)
      expect(await tabs(forum)).toEqual(['Forum', 'Settings', 'Subscribers'])
    }
    const forum = await s.forum({ grade_type: 'value', grade_max: 10 })
    expect([await tabs(forum), await tabs(forum, s.student)]).toEqual([['Forum', 'Settings', 'Grade people', 'Subscribers'], []])
    expect(await tabs(await s.forum({ subscription_mode: 'disabled' }))).toEqual(['Forum', 'Settings'])
    // Turned off again: nobody can type a mark any more.
    await s.change(forum, { grade_type: 'none' })
    await expect(api.grading({ activityId: forum.id })).rejects.toMatchObject(gone)
    await s.change(forum, { grade_type: 'value', grade_max: 10 })
    await api.grade({ activityId: forum.id, userId: s.student.id, points: 9, feedback: '' })
    expect(await s.mark(forum, s.student)).toBe(9)
  })
})

describe('completion', () => {
  it('comes with the posts the forum asks for, and goes when they are removed', async () => {
    const forum = await s.forum({ completion_posts: 3, completion_discussions: 1, completion_replies: 1 }, { completion_rule: 'submitted' })
    const discussionId = await s.start(s.student, forum)
    await s.reply(s.student, discussionId)
    expect(await s.done(forum, s.student)).toBe(false)
    const last = await s.reply(s.student, discussionId)
    expect(await s.done(forum, s.student)).toBe(true)
    for (let i = 0; i < 3; i++) await s.reply(s.other, discussionId)
    expect(await s.done(forum, s.other)).toBe(false)

    const teacher = s.t.as(s.teacher).forums
    await teacher.removePost({ discussionId, postId: last })
    expect(await s.done(forum, s.student)).toBe(false)
    await s.reply(s.student, discussionId)
    expect(await s.done(forum, s.student)).toBe(true)
    await teacher.remove({ discussionId })
    expect(await s.done(forum, s.student)).toBe(false)
  })

  it('needs one post of any kind when nothing is asked', async () => {
    const forum = await s.forum({}, { completion_rule: 'submitted' })
    const discussionId = await s.start(s.teacher, forum)
    await s.reply(s.student, discussionId)
    expect([await s.done(forum, s.student), await s.done(forum, s.other)]).toEqual([true, false])
    // Who was done stays so, and the others need more.
    await s.change(forum, { completion_posts: 2 })
    await s.reply(s.other, discussionId)
    expect(await s.done(forum, s.other)).toBe(false)
    await s.reply(s.other, discussionId)
    expect([await s.done(forum, s.student), await s.done(forum, s.other)]).toEqual([true, true])
  })
})
