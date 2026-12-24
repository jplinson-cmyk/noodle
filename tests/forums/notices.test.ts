import { beforeEach, describe, expect, it } from 'vitest'
import { config } from '../../server/config.ts'
import { sendDigests } from '../../server/modules/forums/digests.ts'
import { gone, makeScene, queriesOf, refused } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene({ title: 'Marine Biology', code: 'BIO-1' })
})
/** Lets the time pass in which an author can still change a post, and sends what waits. */
const later = async (minutes = 31) => {
  await s.at(new Date(Date.now() + minutes * 60_000))
  await s.work()
}
const mailsTo = async (user: { email: string }) => (await s.t.mails()).filter((mail) => mail.to.includes(user.email))
const bell = async (user: typeof s.student) => (await s.t.notices(user)).map((notice) => notice.title)
const choose = (user: typeof s.student, digest: 'none' | 'full' | 'subjects') => s.t.as(user).forums.savePreferences({ digest, subscribe: true, track: true })

describe('who follows a forum', () => {
  it('is up to each person, or not, as the forum says', async () => {
    const optional = await s.forum({ subscription_mode: 'optional' })
    const auto = await s.forum({ subscription_mode: 'auto' })
    const forced = await s.forum({ subscription_mode: 'forced' })
    const disabled = await s.forum({ subscription_mode: 'disabled' })
    const seen = async (forum: { id: number }) => {
      const { follows, canChoose } = await s.board(s.student, forum)
      return [follows, canChoose]
    }
    expect([await seen(optional), await seen(auto), await seen(forced), await seen(disabled)]).toEqual([
      [false, true],
      [true, true],
      [true, false],
      [false, false],
    ])
    const api = s.t.as(s.student).forums
    await api.subscribe({ activityId: optional.id, on: true })
    await api.subscribe({ activityId: auto.id, on: false })
    expect([await seen(optional), await seen(auto)]).toEqual([
      [true, true],
      [false, true],
    ])
    for (const forum of [forced, disabled]) {
      await expect(api.subscribe({ activityId: forum.id, on: true })).rejects.toMatchObject(refused)
      await expect(api.follow({ discussionId: await s.start(s.teacher, forum), on: true })).rejects.toMatchObject(refused)
    }
  })

  it('or follows one discussion, by hand or by writing in it', async () => {
    const forum = await s.forum()
    const discussionId = await s.start(s.teacher, forum)
    const elsewhere = await s.start(s.teacher, forum)
    const follows = async (user: typeof s.student, id: number) => (await s.thread(user, id)).follows
    await s.t.as(s.student).forums.follow({ discussionId, on: true })
    expect([await follows(s.student, discussionId), await follows(s.student, elsewhere), (await s.board(s.student, forum)).follows]).toEqual([true, false, false])
    // Following the forum and not this one.
    await s.t.as(s.student).forums.subscribe({ activityId: forum.id, on: true })
    await s.t.as(s.student).forums.follow({ discussionId, on: false })
    expect([await follows(s.student, discussionId), await follows(s.student, elsewhere)]).toEqual([false, true])

    await s.reply(s.other, discussionId)
    expect(await follows(s.other, discussionId)).toBe(true)
    await s.reply(s.other, discussionId, { subscribe: false })
    expect(await follows(s.other, discussionId)).toBe(false)
    await s.t.as(s.other).forums.savePreferences({ digest: 'none', subscribe: false, track: true })
    await s.reply(s.other, elsewhere)
    expect(await follows(s.other, elsewhere)).toBe(false)
    await s.reply(s.other, elsewhere, { subscribe: true })
    expect(await follows(s.other, elsewhere)).toBe(true)
  })

  it('is a list that teachers can open and change', async () => {
    const forum = await s.forum()
    const stranger = await s.make.user()
    await s.make.student(s.course, { name: 'Sven Suspended', suspended_at: new Date() })
    await s.make.student(s.course, { name: 'Erased', erased_at: new Date() })
    const left = await s.make.user({ name: 'Lena Left' })
    await s.make.enrolment({ course_id: s.course.id, user_id: left.id, ended_at: new Date() })
    const api = s.t.as(s.teacher).forums
    const list = async (search = '') => (await api.subscribers({ activityId: forum.id, search })).people.map((person) => [person.name, person.subscribed])
    expect(await list()).toEqual([
      ['Omar Haddad', false],
      ['Priya Shah', false],
      ['Tomas Reyes', false],
    ])
    await api.subscribePerson({ activityId: forum.id, userId: s.student.id, on: true })
    expect(await list('PRIYA')).toEqual([['Priya Shah', true]])
    expect(await list('%')).toEqual([])
    for (const { id: userId } of [stranger, left]) await expect(api.subscribePerson({ activityId: forum.id, userId, on: true })).rejects.toMatchObject(gone)
    await expect(s.t.as(s.student).forums.subscribers({ activityId: forum.id })).rejects.toMatchObject(refused)
    await expect(s.t.as(s.student).forums.subscribePerson({ activityId: forum.id, userId: s.student.id, on: true })).rejects.toMatchObject(refused)

    await s.set(forum, { subscription_mode: 'forced' })
    expect(await api.subscribers({ activityId: forum.id })).toMatchObject({ mode: 'forced', canChange: false, total: 3 })
    await expect(api.subscribePerson({ activityId: forum.id, userId: s.student.id, on: false })).rejects.toMatchObject(refused)
  })
})

describe('a new post', () => {
  it('rings at once and is mailed when its author can no longer change it', async () => {
    const forum = await s.forum({ subscription_mode: 'forced' }, { title: 'Coral reefs' })
    const discussionId = await s.start(s.student, forum, { title: 'Bleaching', body: 'What is **it**?' })
    await s.work()
    expect([await bell(s.other), await bell(s.student)]).toEqual([['New discussion: "Bleaching"'], []])
    expect((await s.t.notices(s.other))[0]).toMatchObject({
      type: 'forum.post',
      body: 'Priya Shah in Coral reefs, Marine Biology',
      url: expect.stringMatching(`^/discussions/${discussionId}\\?post=`),
    })
    expect(await s.t.mails()).toEqual([])

    await s.t.as(s.student).forums.edit({ discussionId, postId: (await s.opening(discussionId)).id, subject: 'Coral bleaching', body: 'Why do they turn **white**?' })
    await later()
    const [mail] = await mailsTo(s.other)
    expect(mail?.subject).toBe('[BIO-1] Coral reefs: Coral bleaching')
    expect(mail?.html).toContain('<strong>white</strong>')
    expect(mail?.text).toContain('By Priya Shah in Marine Biology')
    expect(mail?.text).toContain(`${config.url.origin}/discussions/${discussionId}`)
    expect([(await mailsTo(s.other)).length, (await mailsTo(s.teacher)).length, (await mailsTo(s.student)).length]).toEqual([1, 1, 0])

    await s.reply(s.other, discussionId, { body: 'The water is too warm.' })
    await later()
    expect((await bell(s.student))[0]).toBe('New reply in "Coral bleaching"')
    expect((await mailsTo(s.student))[0]?.subject).toBe('[BIO-1] Coral reefs: Re: Coral bleaching')
  })

  it('is mailed at once when staff ask for it, but not when a student does', async () => {
    const forum = await s.forum({ subscription_mode: 'forced' })
    await s.start(s.student, forum, { mail_now: true })
    await s.work()
    expect(await s.t.mails()).toEqual([])
    const discussionId = await s.start(s.teacher, forum, { mail_now: true })
    await s.work()
    expect([(await mailsTo(s.student)).length, (await mailsTo(s.other)).length]).toEqual([1, 1])
    await s.reply(s.teacher, discussionId, { mail_now: true })
    await s.work()
    expect(await mailsTo(s.student)).toHaveLength(2)
  })

  it('is not mailed to who may no longer read it, or when it is gone', async () => {
    const forum = await s.forum({ subscription_mode: 'forced' })
    const discussionId = await s.start(s.student, forum)
    const reply = await s.reply(s.student, discussionId, { body: 'Too much' })
    await s.db.updateTable('enrolments').set({ ended_at: new Date() }).where('user_id', '=', s.other.id).execute()
    await s.t.as(s.teacher).forums.removePost({ discussionId, postId: reply })
    await later()
    expect([(await mailsTo(s.other)).length, (await mailsTo(s.teacher)).length]).toEqual([0, 1])
    expect(JSON.stringify(await s.t.mails())).not.toContain('Too much')
  })

  it('waits for the day it is shown', async () => {
    const forum = await s.forum({ subscription_mode: 'forced' })
    await s.at('2026-01-05 09:00')
    await s.start(s.teacher, forum, { title: 'Exam', display_from: '2026-01-06T09:00' })
    await later(60)
    expect([await bell(s.student), (await s.t.mails()).length]).toEqual([[], 0])
    await s.at('2026-01-06 09:01')
    await s.work()
    expect([await bell(s.student), (await mailsTo(s.student)).length]).toEqual([['New discussion: "Exam"'], 1])
  })

  it('that is private reaches one person', async () => {
    const forum = await s.forum({ subscription_mode: 'forced' })
    const discussionId = await s.start(s.other, forum, { title: 'Dates' })
    const postId = await s.reply(s.student, discussionId)
    await s.reply(s.teacher, discussionId, { postId, privately: true, body: 'Only for you' })
    await later()
    expect(await bell(s.student)).toContain('Private reply to you in "Dates"')
    expect(JSON.stringify([await bell(s.other), await mailsTo(s.other)])).not.toMatch(/Private|Only for you/)
  })

  it('tells who may not read answers yet nothing in a question and answer forum', async () => {
    const forum = await s.forum({ type: 'qanda', subscription_mode: 'forced' })
    const discussionId = await s.start(s.teacher, forum, { title: 'Why?' })
    await s.reply(s.student, discussionId, { body: 'The answer is 42' })
    await later()
    expect(JSON.stringify([await bell(s.other), await mailsTo(s.other)])).not.toMatch(/42|New reply/)
    expect((await bell(s.teacher))[0]).toBe('New reply in "Why?"')
  })

  it('reaches nobody else in a forum that nobody follows', async () => {
    const forum = await s.forum()
    const discussionId = await s.start(s.student, forum)
    await s.reply(s.other, discussionId)
    await s.reply(s.teacher, discussionId)
    await later()
    expect([await bell(s.student), await bell(s.other), await bell(s.teacher)]).toEqual([
      ['New reply in "A question"', 'New reply in "A question"'],
      ['New reply in "A question"'],
      [],
    ])
  })
})

describe('an announcement', () => {
  const settings = { students_can_start: false, subscription_mode: 'optional' } as const

  it('goes to everyone in the course who may see it, at once', async () => {
    const board = await s.forum(settings, { title: 'News' })
    const suspended = await s.make.student(s.course, { suspended_at: new Date() })
    const left = await s.make.user()
    await s.make.enrolment({ course_id: s.course.id, user_id: left.id, ended_at: new Date() })
    await choose(s.other, 'subjects')
    await s.start(s.teacher, board, { title: 'No lesson on Friday', body: 'See you on Monday.' })
    await s.work()
    for (const user of [s.student, s.other])
      expect([await bell(user), (await mailsTo(user))[0]?.subject]).toEqual([['New announcement: No lesson on Friday'], '[BIO-1] News: No lesson on Friday'])
    expect((await s.t.notices(s.student))[0]?.type).toBe('forum.announcement')
    for (const user of [suspended, left, s.teacher]) expect([await bell(user), await mailsTo(user)]).toEqual([[], []])
  })

  it('on a hidden board tells no student', async () => {
    const board = await s.forum(settings, { is_visible: false })
    await s.start(s.teacher, board)
    await s.work()
    expect([await bell(s.student), await mailsTo(s.student)]).toEqual([[], []])
  })
})

describe('the daily summary', () => {
  it('takes the place of the emails for each post', async () => {
    const forum = await s.forum({ subscription_mode: 'forced' }, { title: 'Reefs *and* seas' })
    await choose(s.other, 'full')
    await s.at('2026-01-05 09:00')
    const discussionId = await s.start(s.student, forum, { title: 'Read [this](https://bad.example)', body: 'One.\n\n```\nnever closed' })
    await s.reply(s.student, discussionId, { body: 'Second post' })
    await s.reply(s.other, discussionId, { body: 'My own' })
    await s.work()
    expect(await bell(s.other)).toHaveLength(2)
    await later()
    expect(await mailsTo(s.other)).toEqual([])
    await s.at('2026-01-05 16:50')
    await s.reply(s.student, discussionId, { body: 'Can still change' })

    await s.at('2026-01-05 17:00')
    await s.t.jobs.run('forum-digests')
    await s.work()
    const [mail] = await mailsTo(s.other)
    expect(mail?.subject).toBe('Forum summary: 2 new posts')
    expect(mail?.html).toContain('<strong>Marine Biology / Reefs *and* seas</strong>')
    for (const text of ['Second post', 'never closed', 'Change how often you get this']) expect(mail?.text).toContain(text)
    expect(mail?.html).toContain(`${config.url.origin}/discussions/${discussionId}?post=`)
    expect(mail?.html).not.toContain('href="https://bad.example')
    // The second post is not swallowed by the open code block of the first.
    expect(mail?.html).toMatch(/<\/pre>[\s\S]*Second post/)
    expect(mail?.text).not.toMatch(/My own|Can still change/)

    // Tomorrow only what is new.
    await s.at('2026-01-06 17:00')
    await s.t.jobs.run('forum-digests')
    await s.work()
    expect((await mailsTo(s.other)).at(-1)?.subject).toBe('Forum summary: 1 new post')
    await s.at('2026-01-07 17:00')
    await s.t.jobs.run('forum-digests')
    await s.work()
    expect(await mailsTo(s.other)).toHaveLength(2)
    expect(await mailsTo(s.teacher)).toHaveLength(4)
  })

  it('has only titles for who wants that, and nothing the person may not read', async () => {
    const forum = await s.forum({ subscription_mode: 'forced' })
    const questions = await s.forum({ type: 'qanda', subscription_mode: 'forced' })
    const board = await s.forum({ students_can_start: false })
    const quiet = await s.forum()
    const hidden = await s.forum({ subscription_mode: 'forced' }, { is_visible: false })
    await choose(s.other, 'subjects')
    await s.at('2026-01-05 09:00')
    const discussionId = await s.start(s.teacher, forum, { title: 'Shown', body: 'Words' })
    await s.reply(s.teacher, discussionId, { postId: await s.reply(s.student, discussionId, { body: 'Mine' }), privately: true, body: 'Private words' })
    await s.reply(s.student, await s.start(s.teacher, questions, { title: 'Question' }), { subject: 'Hidden answer' })
    await s.start(s.teacher, board, { title: 'Announced' })
    await s.start(s.teacher, quiet, { title: 'Not followed' })
    await s.start(s.teacher, hidden, { title: 'Hidden forum' })
    await s.start(s.teacher, forum, { title: 'Not yet', display_from: '2026-02-01T09:00' })
    await s.at('2026-01-05 17:00')
    await s.t.jobs.run('forum-digests')
    await s.work()
    const mail = (await mailsTo(s.other)).find((one) => one.subject.startsWith('Forum summary'))
    expect(mail?.subject).toBe('Forum summary: 3 new posts')
    expect(mail?.text).toMatch(/Shown[\s\S]*Re: Shown[\s\S]*Question/)
    expect(mail?.text).not.toMatch(/Words|Private|Hidden|Announced|Not followed|Not yet/)
  })

  it('that cannot be made for one person still reaches the others', async () => {
    const forum = await s.forum({ subscription_mode: 'forced' })
    await choose(s.student, 'full')
    await choose(s.other, 'full')
    await s.db.insertInto('user_preferences').values({ user_id: s.student.id, name: 'forum_digest_until', value: '"no date"' }).execute()
    await s.at('2026-01-05 09:00')
    await s.start(s.teacher, forum)
    await s.at('2026-01-05 17:00')
    await expect(s.t.jobs.run('forum-digests')).rejects.toThrow()
    await s.work()
    expect((await mailsTo(s.other)).map((mail) => mail.subject)).toEqual(['Forum summary: 1 new post'])
  })

  it('needs as many queries for five posts as for one', async () => {
    const forum = await s.forum({ subscription_mode: 'forced' })
    await choose(s.other, 'full')
    const discussionId = await s.start(s.student, forum)
    const count = async () => {
      await s.db.deleteFrom('user_preferences').where('name', '=', 'forum_digest_until').execute()
      return queriesOf(s.as(s.other), sendDigests)
    }
    await s.at(new Date(Date.now() + 31 * 60_000))
    const one = await count()
    for (let i = 0; i < 4; i++) await s.reply(s.student, discussionId)
    await s.at(new Date(Date.now() + 31 * 60_000))
    expect(await count()).toBe(one)
  })
})
