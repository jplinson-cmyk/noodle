import { beforeEach, describe, expect, test } from 'vitest'
import { files } from '../../server/core/files.ts'
import { updateItem } from '../../server/core/gradebook.ts'
import * as submissions from '../../server/modules/assignments/submissions.ts'
import { findTask } from '../../server/modules/assignments/task.ts'
import { type Class, day, from, hour, makeClass, refused, type User, wrong } from './class.ts'

let c: Class
beforeEach(async () => {
  c = await makeClass()
})

describe('a draft', () => {
  test('is saved and stays private', async () => {
    const { ada, teacher, assistant, t, make } = c
    expect(await c.save(ada, 'My secret draft', [await c.upload(ada, 'notes.txt')])).toEqual({ isSent: false })
    const draft = await c.work(ada)
    expect([draft.status, draft.body]).toEqual(['draft', 'My secret draft'])
    const mine = await c.mine(ada)
    expect([mine.draft?.body, mine.draft?.files[0]?.name, mine.sent]).toEqual(['My secret draft', 'notes.txt', null])

    // Staff learn that there is one, and neither the page nor the file exists for them.
    const [file] = await c.filesOf(draft.id)
    for (const staff of [teacher, assistant, await make.administrator()]) {
      const list = await c.list(staff)
      expect(list.rows[0]).toMatchObject({ name: 'Ada First', status: 'draft', submissionId: null, text: '', files: [] })
      expect(JSON.stringify(list)).not.toMatch(/secret|notes\.txt/)
      await refused(c.grader(staff, { submissionId: draft.id }), 404)
      expect((await t.http(staff).get(`/files/${file?.id}`)).statusCode).toBe(404)
      const page = await c.grader(staff, { activityId: c.activityId, key: String(ada.id) })
      expect(page.work).toBeNull()
      expect(JSON.stringify(page)).not.toMatch(/secret|notes\.txt/)
    }
  })

  test('is emptied by removing it, and an extension stays', async () => {
    const { ada, ben, t, activityId } = c
    await c.extend(ada, from(30 * day))
    await c.save(ada, 'text', [await c.upload(ada, 'a.txt')])
    await t.as(ada).assignments.removeWork({ activityId })
    const work = await c.work(ada)
    expect(work).toMatchObject({ body: null, modified_at: null, status: 'draft' })
    expect(work.extended_until).not.toBeNull()
    expect(await c.filesOf(work.id)).toEqual([])

    await c.sent(ben)
    await refused(t.as(ben).assignments.removeWork({ activityId }), 403)
    await refused(t.as(await c.make.student(c.course)).assignments.removeWork({ activityId }), 404)
  })

  test('lets its writer remove one file, and nobody else', async () => {
    const { ada, ben, t, activityId, make } = c
    await c.save(ada, null, [await c.upload(ada, 'mine.txt')])
    const draft = await c.work(ada)
    const [file] = await c.filesOf(draft.id)
    const remove = (user: User, fileId = file?.id ?? 0) => t.as(user).assignments.removeFile({ activityId, fileId })

    await refused(remove(ben), 404)
    await t.at(from(hour))
    await remove(ada)
    expect(await c.filesOf(draft.id)).toEqual([])
    expect((await c.work(ada)).modified_at).toEqual(new Date())

    const sent = await c.sent(ben)
    const kept = await make.file({ attachable_type: 'submission', attachable_id: sent.id, collection: 'work', uploaded_by: ben.id })
    await refused(remove(ben, kept.id), 403)
    expect(await c.filesOf(sent.id)).toHaveLength(1)
  })
})

describe('handing in', () => {
  test('records the time of the server, the completion and the log', async () => {
    const { ada } = c
    await c.t.at('2026-03-02 10:00')
    await c.set({ due_at: from(day), completion_rule: 'submitted' })
    expect(await c.handIn(ada, 'Final answer')).toEqual({ isSent: true })
    const work = await c.work(ada)
    expect([work.status, work.submitted_at]).toEqual(['submitted', new Date('2026-03-02T10:00:00Z')])
    expect(await c.done()).toEqual([ada.id])
    expect(await c.events('submission.submitted')).toMatchObject([{ user_id: ada.id, course_id: c.course.id, data: { number: 1 } }])
    expect((await c.mine(ada)).sent).toMatchObject({ body: 'Final answer', isLate: false })
  })

  test('refuses empty work, and a file alone is enough', async () => {
    const { ada } = c
    expect(await wrong(c.submit(ada))).toEqual({ body: 'Write something or add a file before you submit.' })
    await c.save(ada, '  \n ')
    expect(await wrong(c.submit(ada))).toHaveProperty('body')
    await c.save(ada, null, [await c.upload(ada, 'essay.txt')])
    expect(await c.submit(ada)).toEqual({ isSent: true })
  })

  test('takes only the kinds of work the teacher chose', async () => {
    const { ada } = c
    await c.setAssignment({ accepts_text: false })
    await c.save(ada, 'text anyway')
    expect((await c.work(ada)).body).toBeNull()
    expect(await wrong(c.submit(ada))).toEqual({ uploads: 'Add a file before you submit.' })
    await c.setAssignment({ accepts_text: true, accepts_files: false })
    expect(await wrong(c.save(ada, 'text', [await c.upload(ada, 'a.txt')]))).toEqual({ uploads: 'This assignment does not take files.' })
    expect(await wrong(c.submit(ada))).toEqual({ body: 'Write something before you submit.' })
    await c.setAssignment({ accepts_text: false })
    await expect(c.submit(ada)).rejects.toThrow()
    expect(await c.mine(ada)).toMatchObject({ takesText: false, takesFiles: false })
  })

  test('counts the files that are saved already', async () => {
    const { ada } = c
    await c.setAssignment({ max_files: 2 })
    await c.save(ada, null, [await c.upload(ada, '1.txt')])
    const [two, three] = [await c.upload(ada, '2.txt'), await c.upload(ada, '3.txt')]
    expect(await wrong(c.save(ada, null, [two, three]))).toEqual({ uploads: 'You can hand in up to 2 files.' })
    await c.save(ada, null, [three])
    expect((await c.filesOf((await c.work(ada)).id)).map((file) => file.name)).toEqual(['1.txt', '3.txt'])
  })

  test('checks words, types and sizes on the server', async () => {
    const { ada } = c
    await c.setAssignment({ word_limit: 3, file_types: 'pdf, docx', max_file_mb: 1 })
    expect(await wrong(c.save(ada, 'one two three four'))).toEqual({ body: 'Your text has 4 words. The limit is 3.' })
    await c.save(ada, 'one\ntwo  three')
    expect(await wrong(c.save(ada, null, [await c.upload(ada, 'a.txt')]))).toEqual({ uploads: 'a.txt cannot be used here. This assignment takes: pdf, docx.' })
    const pdf = (kb: number) => Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(kb * 1024, 'x')])
    expect(await wrong(c.save(ada, null, [await c.upload(ada, 'big.pdf', pdf(1500))]))).toEqual({ uploads: 'big.pdf is too large. The limit is 1 MB.' })
    await c.save(ada, null, [await c.upload(ada, 'ok.pdf', pdf(900))])
    await expect(c.upload(ada, 'page.html', '<html><script>1</script></html>').then((note) => c.save(ada, null, [note]))).rejects.toThrow()
  })

  test('needs the statement when the teacher asks for it', async () => {
    const { ada } = c
    await c.setAssignment({ require_statement: true })
    await c.save(ada, 'text')
    expect(await wrong(c.submit(ada))).toEqual({ statement: 'Tick this before you submit.' })
    await c.submit(ada, true)
    expect(await wrong(c.sendNewer(ada, 'newer'))).toHaveProperty('statement')
  })

  test('happens once when it is asked twice', async () => {
    const { ada } = c
    await c.save(ada, 'once')
    const answers = await Promise.allSettled([c.submit(ada), c.submit(ada)])
    expect(answers.some((answer) => answer.status === 'fulfilled')).toBe(true)
    expect(await c.works()).toHaveLength(1)
    expect(await c.events('submission.submitted')).toHaveLength(1)

    // A second click that was let through before the first one was done.
    const ctx = await c.t.ctxOf(ada)
    expect(await submissions.submit(ctx, await findTask(ctx, c.activityId), await c.work(ada))).toBe(true)
    expect(await c.events('submission.submitted')).toHaveLength(1)
  })

  test('two first drafts at once are one', async () => {
    await Promise.all([c.save(c.ada, 'one'), c.save(c.ada, 'two')])
    expect(await c.works()).toHaveLength(1)
  })
})

describe('dates', () => {
  test('late work is taken and labelled until the cut-off date', async () => {
    const { ada, t } = c
    await t.at('2026-03-02 10:00')
    await c.set({ due_at: from(day), closes_at: from(2 * day) })
    await t.at('2026-03-04 10:00')
    await refused(c.save(ada, 'too late'), 403)
    expect(await c.works()).toEqual([])
    await t.at('2026-03-03 11:00')
    await c.handIn(ada, 'a bit late')
    expect((await c.mine(ada)).sent?.isLate).toBe(true)
  })

  test('an extension lets one student in after closing', async () => {
    const { ada, ben } = c
    await c.set({ due_at: from(-2 * day), closes_at: from(-day) })
    await c.extend(ada, from(day))
    await c.handIn(ada, 'thanks')
    expect((await c.mine(ada)).sent?.isLate).toBe(false)
    await refused(c.save(ben, 'me too'), 403)
    expect(await c.works()).toHaveLength(1)
  })

  test('an override moves the dates of one student or one group', async () => {
    const { ada, ben, make, course, activityId } = c
    await c.set({ due_at: from(-day), closes_at: from(-hour) })
    await make.assignmentOverride({ activity_id: activityId, user_id: ada.id, due_at: from(day), closes_at: from(2 * day) })
    await c.handIn(ada, 'in time')
    expect((await c.mine(ada)).sent?.isLate).toBe(false)
    await refused(c.save(ben, 'too late'), 403)
    const group = await make.groupOf(course, [ben])
    await make.assignmentOverride({ activity_id: activityId, group_id: group.id, closes_at: from(day) })
    await c.handIn(ben, 'late')
    expect((await c.mine(ben)).sent?.isLate).toBe(true)
  })

  test('before the start the page can only be read, and an earlier start opens it for one student', async () => {
    const { ada, ben, make, activityId } = c
    await c.set({ opens_at: from(7 * day), due_at: from(14 * day) })
    expect(await c.mine(ben)).toMatchObject({ opensAt: from(7 * day), canWrite: false })
    await refused(c.save(ben, 'Too early'), 403)
    await make.assignmentOverride({ activity_id: activityId, user_id: ada.id, opens_at: from(-day) })
    expect(await c.mine(ada)).toMatchObject({ opensAt: null, canWrite: true })
    await c.save(ada, 'Allowed')
  })

  test('last modified follows the writer and never the marker', async () => {
    const { ada, t } = c
    await t.at('2026-03-02 10:00')
    await c.save(ada, 'One')
    await t.at('2026-03-02 11:00')
    await c.submit(ada)
    await c.mark(await c.work(ada), 40, 'Hidden')
    await c.apply(c.teacher, [ada.id], { do: 'lock' })
    expect((await c.mine(ada)).sent?.modifiedAt).toEqual(new Date('2026-03-02T10:00:00Z'))
  })
})

describe('newer versions', () => {
  test('replace the last one, and both are kept', async () => {
    const { ada } = c
    await c.sent(ada, { body: 'First answer' })
    expect((await c.mine(ada)).canSendAgain).toBe(true)
    await c.sendNewer(ada, 'Better answer')
    expect((await c.works()).map(({ number, status, body }) => [number, status, body])).toEqual([
      [1, 'marked', 'First answer'],
      [2, 'submitted', 'Better answer'],
    ])
    expect((await c.list(c.teacher)).toMark).toBe(1)
  })

  test('take the ticked files along, and only those of the student', async () => {
    const { ada, ben, make } = c
    await c.handIn(ada, null, [await c.upload(ada, 'one.txt'), await c.upload(ada, 'two.txt')])
    const first = await c.work(ada)
    const [, two] = await c.filesOf(first.id)
    const foreign = await make.file({ attachable_type: 'submission', attachable_id: (await c.sent(ben)).id, collection: 'work', name: 'theirs.txt' })
    await c.sendNewer(ada, null, { keep: [two?.id ?? 0, foreign.id], uploads: [await c.upload(ada, 'three.txt')] })
    const next = await c.work(ada)
    const theirs = await c.filesOf(next.id)
    expect([next.number, theirs.map((file) => file.name)]).toEqual([2, ['two.txt', 'three.txt']])
    expect(await c.filesOf(first.id)).toHaveLength(2)
    expect(theirs[0]?.path).not.toBe(two?.path)
  })

  test('cannot be empty, and a draft cannot be sent this way', async () => {
    const { ada, ben } = c
    await c.handIn(ada, null, [await c.upload(ada, 'essay.txt')])
    expect(await wrong(c.sendNewer(ada, null))).toHaveProperty('body')
    expect((await c.work(ada)).status).toBe('submitted')
    await c.save(ben, 'draft')
    expect(await wrong(c.sendNewer(ben, 'x'))).toEqual({ submission: 'You can no longer send a newer version of this work.' })
    expect(await c.works()).toHaveLength(2)
  })

  test('stop at the maximum number of attempts', async () => {
    const { ada, make, activityId, teacher, t } = c
    await c.setAssignment({ max_attempts: 2 })
    await c.sent(ada)
    await c.sendNewer(ada, 'second')
    expect(await c.mine(ada)).toMatchObject({ number: 2, maxAttempts: 2, canSendAgain: false })
    expect(await wrong(c.sendNewer(ada, 'third'))).toEqual({ submission: 'No attempts are left for this work.' })
    const second = { submissionId: (await c.work(ada)).id }
    expect((await c.grader(teacher, second)).hasAttemptsLeft).toBe(false)
    expect(await wrong(t.as(teacher).assignments.returnWork({ ...second, note: 'Again', until: null }))).toHaveProperty('submission')
    expect(await c.works()).toHaveLength(2)

    await make.assignmentOverride({ activity_id: activityId, user_id: ada.id, max_attempts: 3 })
    expect(await c.mine(ada)).toMatchObject({ maxAttempts: 3, canSendAgain: true })
    await c.sendNewer(ada, 'third')
  })
})

describe('without the step "Submit assignment"', () => {
  beforeEach(async () => {
    await c.setAssignment({ require_submit: false })
    await c.set({ completion_rule: 'submitted' })
  })

  test('saving sends, and sent work can be edited until it is marked', async () => {
    const { ada, t, activityId } = c
    expect(await c.save(ada, 'First')).toEqual({ isSent: true })
    expect(await c.done()).toEqual([ada.id])
    expect(await c.mine(ada)).toMatchObject({ canWrite: true, hasSubmitStep: false, sent: { body: 'First' } })
    await c.save(ada, 'Second')
    expect((await c.works()).map((work) => [work.status, work.body])).toEqual([['submitted', 'Second']])
    expect(await wrong(c.save(ada, '  '))).toHaveProperty('body')

    // A hidden mark stops changes, and the page does not say that there is one.
    const before = await c.home(ada)
    await c.mark(await c.work(ada), 40)
    expect(await c.home(ada)).toEqual(before)
    const message = { submission: 'You can no longer change this work.' }
    expect(await wrong(c.save(ada, 'Third'))).toEqual(message)
    expect(await wrong(t.as(ada).assignments.removeWork({ activityId }))).toEqual(message)
    expect((await c.work(ada)).body).toBe('Second')
  })

  test('removing sent work takes the completion back', async () => {
    const { ada, t, activityId } = c
    await c.save(ada, 'First')
    await t.as(ada).assignments.removeWork({ activityId })
    expect(await c.done()).toEqual([])
    expect((await c.work(ada)).status).toBe('draft')
  })
})

describe('marks', () => {
  test('stay hidden until release, in every answer', async () => {
    const { ada, ben, t } = c
    await c.setAssignment({ feedback_files: true })
    const sent = await c.sent(ada)
    const before = await c.home(ada)
    await c.mark(sent, 73, 'Hidden words', c.teacher, { uploads: [await c.upload(c.teacher, 'comments.txt')] })
    const [file] = await c.filesOf(sent.id, 'feedback')
    const open = async (user: User) => (await t.http(user).get(`/files/${file?.id}`)).statusCode
    expect(await c.home(ada)).toEqual(before)
    expect(await open(ada)).toBe(404)

    await updateItem(t.ctx, await c.item(), { is_visible: true })
    expect(await c.mine(ada)).toMatchObject({
      isMarked: true,
      canSendAgain: false,
      feedback: { grade: '73.00 / 100.00', comments: 'Hidden words', gradedBy: 'Theo Teacher', files: [{ name: 'comments.txt' }] },
    })
    expect(await open(ada)).toBe(200)
    expect(await open(ben)).toBe(404)
    expect((await c.mine(ben)).feedback).toBeNull()

    // Hidden again for this student alone, in the gradebook.
    await c.db.updateTable('grades').set({ is_hidden: true }).execute()
    expect((await c.mine(ada)).feedback).toBeNull()
    expect(await open(ada)).toBe(404)
  })

  test('are not shown as the note of a returned version when held work goes back to draft', async () => {
    const { ada, teacher } = c
    await c.setAssignment({ workflow: true })
    await c.giveBack(await c.sent(ada))
    await c.handIn(ada, 'Second try')
    await c.mark(await c.work(ada), 10, 'Not for your eyes yet')
    await c.apply(teacher, [ada.id], { do: 'draft' })
    expect(JSON.stringify(await c.mine(ada))).not.toContain('Not for your eyes')
  })

  test('stop newer versions without a word while they are hidden', async () => {
    const { ada, ben } = c
    await c.mark(await c.sent(ada), 50)
    expect((await c.mine(ada)).canSendAgain).toBe(true)
    expect(await wrong(c.sendNewer(ada, 'changed'))).toEqual({ submission: 'You can no longer send a newer version of this work.' })
    await refused(c.save(ada, 'x'), 403)

    await c.sent(ben)
    await c.set({ due_at: from(-2 * day), closes_at: from(-day) })
    expect((await c.mine(ben)).canSendAgain).toBe(false)
    await refused(c.sendNewer(ben, 'x'), 403)
    expect(await c.works()).toHaveLength(2)
  })

  test('the teacher can keep the name of the marker', async () => {
    await c.setAssignment({ hide_grader: true })
    await c.setItem({ is_visible: true })
    await c.mark(await c.sent(c.ada), 50)
    expect((await c.mine(c.ada)).feedback).toMatchObject({ grade: '50.00 / 100.00', gradedBy: null })
    expect(JSON.stringify(await c.home(c.ada))).not.toContain('Theo')
  })

  test('another attempt starts by itself until the student passes', async () => {
    const { ada, ben } = c
    await c.setAssignment({ reopen: 'until_pass', max_attempts: 2 })
    await c.setItem({ pass_points: 50, is_visible: true })
    await c.mark(await c.sent(ada), 40)
    await c.mark(await c.sent(ben), 60)
    expect(await c.work(ada)).toMatchObject({ number: 2, status: 'draft' })
    expect((await c.work(ben)).number).toBe(1)
    expect(await c.mine(ada)).toMatchObject({ isReturned: true, returnNote: null })
    await c.handIn(ada, 'better')
    await c.mark(await c.work(ada), 45)
    expect((await c.work(ada)).number).toBe(2)
  })
})

describe('who can hand in', () => {
  test('not staff', async () => {
    const { teacher, assistant, make } = c
    for (const person of [teacher, assistant, await make.administrator(), await make.manager()]) {
      expect(await c.home(person)).toMatchObject({ student: null, summary: { students: 2 } })
      await refused(c.save(person, 'x'), 403)
      await refused(c.submit(person), 403)
    }
    expect(await c.works()).toEqual([])
  })

  test('not while the work is locked', async () => {
    const { ada, teacher } = c
    await c.save(ada, 'draft')
    await c.apply(teacher, [ada.id], { do: 'lock' })
    expect(await c.mine(ada)).toMatchObject({ isLocked: true, canWrite: false })
    await refused(c.save(ada, 'new'), 403)
    await refused(c.submit(ada), 403)
    await c.apply(teacher, [ada.id], { do: 'unlock' })
    await c.submit(ada)
    await c.apply(teacher, [ada.id], { do: 'lock' })
    expect((await c.mine(ada)).canSendAgain).toBe(false)
    expect(await wrong(c.sendNewer(ada, 'x'))).toHaveProperty('submission')
  })

  test('nobody opens it from outside, when it is hidden, or as another type', async () => {
    const { ada, make, course, t } = c
    await refused(c.home(await make.user()), 404)
    const page = await make.page({ course_id: course.id })
    await refused(t.as(ada).assignments.home({ activityId: page.id }), 404)
    await c.set({ is_visible: false })
    await refused(c.home(ada), 404)
  })
})

test('comments are shared by the writer and the markers only', async () => {
  const { ada, ben, teacher, t } = c
  const sent = await c.sent(ada)
  const add = (user: User, body: string) => t.as(user).assignments.comment({ submissionId: sent.id, body })
  const read = (user: User) => t.as(user).assignments.comments({ submissionId: sent.id })
  await add(ada, 'Is <b>this</b> fine?')
  expect((await read(teacher)).comments).toMatchObject([{ writer: 'Ada First', body: 'Is <b>this</b> fine?' }])
  expect(await wrong(add(teacher, ' '))).toHaveProperty('body')
  await add(teacher, 'Yes')
  expect((await read(ada)).comments.map((comment) => comment.writer)).toEqual(['You', 'Theo Teacher'])
  await refused(read(ben), 404)
  await refused(add(ben, 'Hello'), 404)

  await c.setAssignment({ hide_grader: true })
  expect((await read(ada)).comments.map((comment) => comment.writer)).toEqual(['You', 'Marker'])
  expect((await read(c.assistant)).comments.map((comment) => comment.writer)).toEqual(['Ada First', 'Theo Teacher'])

  await c.setCourse({ ends_at: from(-hour) })
  expect((await read(ada)).canAdd).toBe(false)
  await refused(add(ada, 'Late'), 403)
})

test('additional files are shown to students', async () => {
  const { ada, teacher, t, activityId } = c
  await files.store(await t.ctxOf(teacher), { to: ['activity', activityId], collection: 'content', upload: await c.upload(teacher, 'template.txt') })
  const { files: extra } = await c.home(ada)
  expect(extra.map((file) => file.name)).toEqual(['template.txt'])
  expect((await t.http(ada).get(extra[0]?.url ?? '')).statusCode).toBe(200)
})
