import { beforeEach, describe, expect, test } from 'vitest'
import { type Class, day, from, hour, makeClass, type User } from './class.ts'

let c: Class
beforeEach(async () => {
  c = await makeClass()
})
const heard = async (user: User) => {
  await c.t.jobs.all()
  return (await c.t.notices(user)).map((notice) => notice.type)
}

describe('new work', () => {
  test('is news for markers only when the teacher wants it', async () => {
    const { ada, ben, teacher, assistant } = c
    await c.handIn(ada, 'One')
    expect([await heard(teacher), await heard(assistant)]).toEqual([[], []])
    await c.setAssignment({ notify_late: true })
    await c.handIn(ben, 'Two')
    expect(await heard(teacher)).toEqual([])
    await c.set({ due_at: from(-hour) })
    await c.sendNewer(ada, 'Three')
    expect([await heard(teacher), await heard(assistant), await heard(ada)]).toEqual([['assignment.received'], ['assignment.received'], []])
    const [notice] = await c.t.notices(teacher)
    expect(notice).toMatchObject({ title: `Late work was handed in for "${c.activity.title}"`, url: `/activities/${c.activityId}/submissions` })
  })

  test('goes to the marker it was given to, or else to those who reach the student', async () => {
    const { ada, ben, teacher, assistant, make, course } = c
    await c.setAssignment({ notify_graders: true, workflow: true, allocation: true })
    await c.set({ group_mode: 'separate' })
    await make.groupOf(course, [ada, assistant])
    await c.handIn(ben, 'Not theirs')
    expect([(await heard(teacher)).length, (await heard(assistant)).length]).toEqual([1, 0])
    await c.handIn(ada, 'Theirs')
    expect([(await heard(teacher)).length, (await heard(assistant)).length]).toEqual([2, 1])
    await c.apply(teacher, [ada.id], { do: 'marker', markerId: teacher.id })
    await c.sendNewer(ada, 'Again')
    expect([(await heard(teacher)).length, (await heard(assistant)).length]).toEqual([3, 1])
  })
})

describe('reminders', () => {
  const remind = () => c.t.jobs.run('assignment-due-reminders')
  const reminders = async (user: User) => (await heard(user)).filter((type) => type === 'assignment.due').length
  /** One after the other, because each of them runs the jobs that wait. */
  const remindersOf = async (...users: User[]) => {
    const counts: number[] = []
    for (const user of users) counts.push(await reminders(user))
    return counts
  }

  beforeEach(async () => {
    await c.t.at('2026-03-02 10:00')
    await c.set({ due_at: from(20 * hour) })
  })

  test('come once for each deadline, and not to those who have sent', async () => {
    const { ada, ben, teacher, make, course } = c
    await c.handIn(ben, 'Done')
    await c.save(ada, 'Only a draft')
    const marked = await make.student(course)
    await c.mark(await c.sent(marked), 5)
    await remind()
    await remind()
    expect(await remindersOf(ada, ben, marked, teacher)).toEqual([1, 0, 0, 0])
    const [mail] = await c.t.mails()
    expect(mail).toMatchObject({ to: ada.email, subject: `"${c.activity.title}" is due within 24 hours` })
    expect(mail?.text).toContain(`/activities/${c.activityId}`)
    await c.set({ due_at: from(22 * hour) })
    await remind()
    await remind()
    expect(await reminders(ada)).toBe(2)
  })

  test('follow an extension and an override', async () => {
    const { ada, ben, make, activityId } = c
    await c.extend(ada, from(3 * day))
    await remind()
    expect([await reminders(ada), await reminders(ben)]).toEqual([0, 1])
    await c.t.at('2026-03-04 22:00')
    await remind()
    expect([await reminders(ada), await reminders(ben)]).toEqual([1, 1])

    await c.set({ due_at: from(30 * day) })
    await make.assignmentOverride({ activity_id: activityId, user_id: ben.id, due_at: from(5 * hour) })
    await remind()
    expect([await reminders(ada), await reminders(ben)]).toEqual([1, 2])
  })

  test('are not for hidden work, a hidden course or a suspended person', async () => {
    const { ada, ben, db } = c
    await db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', ben.id).execute()
    await c.set({ is_visible: false })
    await remind()
    await c.set({ is_visible: true })
    await c.setCourse({ is_published: false })
    await remind()
    expect([await reminders(ada), await reminders(ben)]).toEqual([0, 0])
    await c.setCourse({ is_published: true })
    await remind()
    expect([await reminders(ada), await reminders(ben)]).toEqual([1, 0])
  })

  test('go by email only to those who want emails', async () => {
    const { ada, ben, db } = c
    await db.updateTable('users').set({ email_notifications: false }).where('id', '=', ada.id).execute()
    await remind()
    expect([await reminders(ada), await reminders(ben)]).toEqual([1, 1])
    expect((await c.t.mails()).map((mail) => mail.to)).toEqual([ben.email])
  })

  test('tell markers once that work still waits', async () => {
    const { ada, teacher, assistant } = c
    await c.set({ due_at: from(-day) })
    await c.setAssignment({ remind_at: from(-hour) })
    await remind()
    expect(await heard(teacher)).toEqual([])
    await c.sent(ada)
    await remind()
    await remind()
    expect([await heard(teacher), await heard(assistant), await heard(ada)]).toEqual([['assignment.marking_due'], ['assignment.marking_due'], []])
  })
})
