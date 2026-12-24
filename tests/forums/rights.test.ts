import { beforeEach, expect, it } from 'vitest'
import { ownPosts, postsOf } from '../../server/modules/forums/own-data.ts'
import { excerptOf, termsOf } from '../../server/modules/forums/search.ts'
import { type Everybody, makeKit, type Outcome, type Role } from '../kit/index.ts'
import { gone, makeScene } from './scene.ts'

const all = (outcome: Outcome) => ({ student: outcome, otherStudent: outcome, assistant: outcome, teacher: outcome, manager: outcome, administrator: outcome })
/** Who is not in the course does not learn that something is there. */
const table = (given: Partial<Record<Role, Outcome>>): Record<Role, Outcome> => ({ guest: 'login', stranger: 404, ...all('ok'), ...given })

/** A forum in a course with separate groups: one discussion for everyone, and one for the group of the student and the assistant. */
async function world() {
  const t = await makeKit()
  const course = await t.make.course({ starts_at: null, ends_at: null })
  const people = await t.everybody(course)
  const forum = await t.make.forum({ course_id: course.id }, { rating_roles: 'all', rating_max: 5 })
  const make = async (user: Everybody['teacher'], group_id: number | null = null) => {
    const discussion = await t.make.discussion({ activity_id: forum.id, user_id: user.id, group_id })
    const post = await t.make.post({ discussion_id: discussion.id, user_id: user.id })
    return { discussionId: discussion.id, postId: post.id }
  }
  return { t, course, forum, activityId: forum.id, make, open: await make(people.teacher), grouped: await make(people.student, people.group.id), ...people }
}
type World = Awaited<ReturnType<typeof world>>
let w: World
beforeEach(async () => {
  w = await world()
})

it('everyone in the course opens a forum and what stands there for everyone', async () => {
  const { activityId, open, expectRights } = w
  await expectRights((api) => api.forums.board({ activityId }), table({}))
  await expectRights((api) => api.forums.search({ activityId, words: 'Jupiter' }), table({}))
  await expectRights((api) => api.forums.thread(open), table({}))
  await expectRights((api) => api.forums.subscribe({ activityId, on: true }), table({}))
  await expectRights((api) => api.forums.track({ activityId, on: true }), table({}))
  await expectRights((api) => api.forums.markAllRead({ activityId }), table({}))
  await expectRights((api) => api.forums.seen({ ...open, postIds: [open.postId] }), table({}))
  await expectRights((api) => api.forums.markRead(open), table({}))
  await expectRights((api) => api.forums.star({ ...open, on: true }), table({}))
  await expectRights((api) => api.forums.follow({ ...open, on: true }), table({}))
  await expectRights((api) => api.forums.setMode({ mode: 'threaded' }), { ...table({}), stranger: 'ok' })
  await expectRights((api) => api.forums.preferences(), { ...table({}), stranger: 'ok' })
  await expectRights((api) => api.forums.savePreferences({ digest: 'full', subscribe: true, track: true }), { ...table({}), stranger: 'ok' })
})

it('a discussion of a group is there for the group only', async () => {
  const { grouped, expectRights } = w
  const notThere = table({ otherStudent: 404 })
  await expectRights((api) => api.forums.thread(grouped), notThere)
  await expectRights((api) => api.forums.star({ ...grouped, on: true }), notThere)
  await expectRights((api) => api.forums.follow({ ...grouped, on: true }), notThere)
  await expectRights((api) => api.forums.markRead(grouped), notThere)
  await expectRights((api) => api.forums.seen({ ...grouped, postIds: [] }), notThere)
  await expectRights((api) => api.forums.replyForm(grouped), notThere)
  await expectRights((api) => api.forums.reply({ ...grouped, body: 'Yes' }), notThere)
  await expectRights((api) => api.forums.rate({ ...grouped, rating: 3 }), table({ otherStudent: 404, student: 403 }))
  await expectRights((api) => api.forums.edit({ ...grouped, subject: 'New', body: 'Text' }), notThere)
  // The opening post goes with its discussion, never alone.
  await expectRights((api) => api.forums.removePost(grouped), table({ ...all(403), otherStudent: 404 }))
})

it('people start discussions in their own group', async () => {
  const { activityId, group, expectRights } = w
  const start = { activityId, title: 'New', body: 'Text', group_id: group.id }
  await expectRights((api) => api.forums.startForm({ activityId }), table({}))
  await expectRights((api) => api.forums.start(start), table({ otherStudent: 400 }))
  await expectRights((api) => api.forums.start({ ...start, group_id: null }), table({ student: 400, otherStudent: 400 }))
})

it('staff look after discussions', async () => {
  const { t, course, open, grouped, expectRights, otherStudent, otherGroup } = w
  const staff = table({ student: 403, otherStudent: 403 })
  const staffOfGroup = table({ student: 403, otherStudent: 404 })
  await expectRights((api) => api.forums.pin({ ...open, on: true }), staff)
  await expectRights((api) => api.forums.pin({ ...grouped, on: true }), staffOfGroup)
  await expectRights((api) => api.forums.lock({ ...grouped, on: false }), staffOfGroup)
  const [one, two] = [await t.make.forum({ course_id: course.id }), await t.make.forum({ course_id: course.id })]
  let there = false
  await expectRights((api, _, role) => {
    if (!['guest', 'stranger', 'student', 'otherStudent'].includes(role)) there = !there
    return api.forums.move({ ...grouped, activityId: there ? one.id : two.id })
  }, staffOfGroup)
  const ofOthers = await w.make(otherStudent, otherGroup.id)
  await expectRights((api) => api.forums.thread(ofOthers), table({ student: 404, assistant: 404 }))
  await expectRights((api) => api.forums.lock({ ...ofOthers, on: false }), table({ student: 404, otherStudent: 403, assistant: 404 }))
  await expectRights(async (api) => api.forums.remove(await w.make(w.student, w.group.id)), staffOfGroup)
  await expectRights((api) => api.forums.edit({ ...open, subject: 'New', body: 'Text' }), staff)
})

it('replies are removed by their author for a while, and by staff', async () => {
  const { t, grouped, student, expectRights } = w
  const reply = () => t.make.post({ discussion_id: grouped.discussionId, parent_id: grouped.postId, user_id: student.id })
  await expectRights(async (api) => api.forums.removePost({ ...grouped, postId: (await reply()).id }), table({ otherStudent: 404 }))
  const withFile = async () => {
    const post = await reply()
    return { ...grouped, postId: post.id, fileId: (await t.make.file({ attachable_type: 'post', attachable_id: post.id, collection: 'content' })).id }
  }
  await expectRights(async (api) => api.forums.removeFile(await withFile()), table({ otherStudent: 404 }))
})

it('marks and subscribers are for staff, within the groups they reach', async () => {
  const { t, course, activityId, student, otherStudent, expectRights } = w
  const staff = table({ student: 403, otherStudent: 403 })
  await expectRights((api) => api.forums.subscribers({ activityId }), staff)
  // Changing them is for who may change the forum.
  await expectRights((api) => api.forums.subscribePerson({ activityId, userId: student.id, on: true }), { ...staff, assistant: 403 })
  await expectRights((api) => api.forums.scales({ courseId: course.id }), { ...staff, assistant: 403 })

  const graded = await t.make.forum({ course_id: course.id }, { grade_max: 10 })
  await t.make.gradeItem({ activity_id: graded.id, course_id: course.id, max_points: 10 })
  await expectRights((api) => api.forums.grading({ activityId: graded.id }), staff)
  const grade = { activityId: graded.id, points: 5, feedback: '' }
  await expectRights((api) => api.forums.grade({ ...grade, userId: student.id }), staff)
  await expectRights((api) => api.forums.grade({ ...grade, userId: otherStudent.id }), { ...staff, assistant: 404 })

  const seen = async (role: 'assistant' | 'teacher') => {
    const api = t.as(w[role]).forums
    return [(await api.grading({ activityId: graded.id })).students, (await api.subscribers({ activityId })).people].map((people) => people.map((person) => person.name))
  }
  expect(await seen('assistant')).toEqual([['Stella Student'], ['Asta Assistant', 'Stella Student']])
  expect(await seen('teacher')).toEqual([
    ['Otto Otherstudent', 'Stella Student'],
    ['Asta Assistant', 'Otto Otherstudent', 'Stella Student', 'Theo Teacher'],
  ])
})

it('the buttons on the page are what the server allows', async () => {
  const s = await makeScene()
  const forum = await s.forum({ rating_roles: 'all', rating_max: 5, lock_after_days: 7 })
  const discussionId = await s.start(s.student, forum)
  await s.reply(s.other, discussionId)
  await s.reply(s.teacher, discussionId, { postId: await s.reply(s.student, discussionId), privately: true })
  await s.reply(s.teacher, discussionId)

  const tries = async (locked: boolean) => {
    await s.t.as(s.teacher).forums.lock({ discussionId, on: locked })
    for (const user of [s.student, s.other, s.teacher]) {
      const api = s.t.as(user).forums
      const works = (call: Promise<unknown>) =>
        call.then(
          () => true,
          (error) => {
            if (error.code !== 'FORBIDDEN') throw error
            return false
          },
        )
      for (const post of (await s.thread(user, discussionId)).posts) {
        if (post.removed) continue
        const at = { discussionId, postId: post.id }
        expect({ ...post.can, delete: undefined, replyPrivately: undefined }, `${user.name}, post ${post.id}, ${locked}`).toEqual({
          update: await works(api.edit({ ...at, subject: post.heading, body: post.body })),
          reply: await works(api.replyForm(at)),
          rate: await works(api.rate({ ...at, rating: 2 })),
        })
        if (post.can.reply) expect((await api.replyForm(at)).canBePrivate).toBe(post.can.replyPrivately)
        if (!post.can.delete) expect(await works(api.removePost(at))).toBe(false)
      }
    }
  }
  await tries(false)
  await tries(true)
  await s.at(new Date(Date.now() + 31 * 60_000))
  await tries(false)
})

it('something else than a forum is not there, and nothing of another forum', async () => {
  const { t, course, teacher, open, activityId } = w
  const api = t.as(teacher).forums
  const page = await t.make.page({ course_id: course.id })
  await expect(api.board({ activityId: page.id })).rejects.toMatchObject(gone)
  await expect(api.startForm({ activityId: page.id })).rejects.toMatchObject(gone)
  await expect(api.edit({ ...open, postId: w.grouped.postId, subject: 'x', body: 'y' })).rejects.toMatchObject(gone)
  await t.db.updateTable('activities').set({ deleted_at: new Date() }).where('id', '=', activityId).execute()
  await expect(api.thread(open)).rejects.toMatchObject(gone)
  await expect(api.board({ activityId })).rejects.toMatchObject(gone)
})

it('words that were written stay words, and no address of a person is sent', async () => {
  const { t, forum, open, student, teacher } = w
  const script = '<script>alert(1)</script> <img src=x onerror=alert(1)>'
  await t.make.post({ discussion_id: open.discussionId, parent_id: open.postId, user_id: student.id, body: script })
  const answers = JSON.stringify([
    await t.as(teacher).forums.thread(open),
    await t.as(teacher).forums.board({ activityId: forum.id }),
    await t.as(teacher).forums.subscribers({ activityId: forum.id }),
    await t.as(student).forums.replyForm(open),
  ])
  expect(answers).not.toContain('@noodle.test')
  expect(excerptOf(`${script}\n\nHello`, ['hello'])).toEqual(['', 'Hello', ''])
})

it('search finds posts with every word, and marks them', async () => {
  const s = await makeScene()
  const forum = await s.forum()
  const boots = await s.start(s.student, forum, { title: 'Hiking boots', body: 'Which do you wear on a volcano?' })
  await s.reply(s.other, boots, { body: 'My **boots** are 50% off_road & strong.' })
  await s.reply(s.other, boots, { body: 'Bring a map.' })
  await s.start(s.student, forum, { title: 'Lunch', body: '&lt;script&gt; is a word' })
  const find = async (words: string, user = s.student) => (await s.t.as(user).forums.search({ activityId: forum.id, words })).posts

  const [reply, opening, ...rest] = await find('BOOTS')
  expect([reply?.heading, opening?.heading, rest.length]).toEqual(['Re: Hiking boots', 'Hiking boots', 0])
  expect(reply?.excerpt).toEqual(['My ', 'boots', ' are 50% off_road & strong.'])
  expect(reply?.author.name).toBe('Omar Haddad')
  expect((await find('volcano boots')).map((post) => post.heading)).toEqual(['Hiking boots'])
  expect([(await find('50%')).length, (await find('%')).length, (await find('_')).length, (await find('volcano map')).length, (await find('  ')).length]).toEqual([1, 1, 1, 0, 0])
  expect(await find('<script>')).toEqual([])
  expect(termsOf('one two  three four five six')).toEqual(['one', 'two', 'three', 'four', 'five'])
  // A sign that means something to a pattern is only a sign.
  expect(excerptOf('What (now', ['(now'])).toEqual(['What ', '(now', ''])
  expect(excerptOf('word '.repeat(200), ['nothing'])[0]).toHaveLength(282)
})

it('the posts of a person are shown to others only as far as they may read them', async () => {
  const s = await makeScene()
  const forum = await s.forum({}, { title: 'Open' })
  const questions = await s.forum({ type: 'qanda' })
  const hidden = await s.forum({}, { is_visible: false })
  await s.at('2026-01-05 09:00')
  const discussionId = await s.start(s.other, forum, { title: 'First', body: 'One' })
  await s.at('2026-01-05 09:01')
  await s.reply(s.other, discussionId, { body: 'Two' })
  const removed = await s.reply(s.other, discussionId, { body: 'Three' })
  await s.t.as(s.other).forums.removePost({ discussionId, postId: removed })
  await s.reply(s.other, await s.start(s.teacher, questions), { body: 'Secret' })
  await s.make.post({ discussion_id: (await s.make.discussion({ activity_id: hidden.id })).id, user_id: s.other.id, body: 'Hidden' })

  const read = async (user: typeof s.student, more: object = {}) =>
    (await postsOf(s.as(user), { userId: s.other.id, courseIds: [s.course.id], onlyStarted: false, page: 1, perPage: 20, ...more })).posts.map((post) => post.body)
  expect(await read(s.student)).toEqual(['Two', 'One'])
  expect((await read(s.teacher)).sort()).toEqual(['Hidden', 'One', 'Secret', 'Two'])
  expect(await read(s.student, { onlyStarted: true })).toEqual(['One'])
  expect(await read(s.student, { page: 2, perPage: 1 })).toEqual(['One'])
  expect(await read(s.student, { courseIds: [] })).toEqual([])
  // The copy of one's own data has everything that is still there.
  expect((await ownPosts(s.as(s.other), s.other.id)).map((post) => [post.discussion, post.text])).toEqual([
    ['First', 'One'],
    ['First', 'Two'],
    ['A question', 'Secret'],
    [expect.any(String), 'Hidden'],
  ])
})
