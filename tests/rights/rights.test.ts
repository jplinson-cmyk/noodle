import { expect, test } from 'vitest'
import type { Context } from '../../server/core/context.ts'
import { encrypt } from '../../server/core/secret.ts'
import * as rights from '../../server/rights/index.ts'
import { canMark, canTeach, guests, learnsIn, onlyAllowed, roleIn, startSwitch, stopSwitch } from '../../server/rights/index.ts'
import type { Kit, Row } from '../kit/index.ts'
import { as, letter, makeWorld } from './world.ts'

/** One request of this person in a real session, which keeps the role that is tried out. */
async function inSession(t: Kit, user: Row<'users'>, id = `session-${user.id}`): Promise<Context> {
  await t.db
    .insertInto('sessions')
    .values({ id, user_id: user.id, payload: '{}', last_activity: Math.floor(Date.now() / 1000) })
    .onConflict((conflict) => conflict.doNothing())
    .execute()
  const { payload } = await t.db.selectFrom('sessions').select('payload').where('id', '=', id).executeTakeFirstOrThrow()
  return { ...as(t, user), session: { id, user_id: user.id, data: JSON.parse(payload) } }
}

test('the last administrator who can log in is protected', async () => {
  const { t, make, people } = await makeWorld()
  const suspended = await make.administrator({ suspended_at: new Date() })
  for (const ask of [rights.user.changeRole, rights.user.suspend, rights.user.erase]) {
    expect(letter(await ask(as(t, suspended), people.admin))).toBe('f')
  }
  expect(await rights.user.suspend(as(t, await make.administrator()), people.admin)).toBe('yes')
})

test('a classmate sees none of the work of another student', async () => {
  const world = await makeWorld()
  const ctx = as(world.t, await world.classmate())
  expect(await rights.submission.view(ctx, await world.submission('submitted'))).toBe('missing')
  expect(await rights.quizAttempt.view(ctx, await world.attempt('graded'))).toBe('missing')
  expect(await rights.grade.view(ctx, await world.grade())).toBe('missing')
  expect(await rights.submission.update(ctx, await world.submission())).not.toBe('yes')
  expect(await rights.quizAttempt.submit(ctx, await world.attempt('in_progress'))).not.toBe('yes')
  expect(await rights.quizAttempt.review(ctx, await world.attempt('graded'))).not.toBe('yes')
})

test('an ended enrolment gives nothing until the person joins again, and a suspended one never does', async () => {
  const world = await makeWorld()
  const { t, student } = world
  const course = await world.courseWith({ self_enrolment: true, enrolment_key: encrypt('KEY12345') })
  const work = { page: await world.page(), submission: await world.submission('submitted'), attempt: await world.attempt('graded'), grade: await world.grade() }
  const change = (values: { ended_at: Date | null; status?: string }) => t.db.updateTable('enrolments').set(values).where('user_id', '=', student.id).execute()

  await change({ ended_at: new Date() })
  const ctx = as(t, student)
  expect(await rights.course.view(ctx, course)).not.toBe('yes')
  expect(await rights.activity.view(ctx, work.page)).not.toBe('yes')
  expect(await rights.submission.view(ctx, work.submission)).not.toBe('yes')
  expect(await rights.quizAttempt.view(ctx, work.attempt)).not.toBe('yes')
  expect(await rights.grade.view(ctx, work.grade)).not.toBe('yes')
  expect(await rights.course.selfEnrol(ctx, course, 'KEY12346')).not.toBe('yes')
  expect(await rights.course.selfEnrol(ctx, course, 'KEY12345')).toBe('yes')

  await change({ ended_at: null, status: 'suspended' })
  expect(await rights.course.view(as(t, student), course)).not.toBe('yes')
  expect(await rights.course.selfEnrol(as(t, student), course, 'KEY12345')).not.toBe('yes')
})

test('a manager who studies in the course takes part but never marks themselves', async () => {
  const world = await makeWorld()
  const { t, make, course } = world
  const manager = await make.manager()
  await make.enrolment({ course_id: course.id, user_id: manager.id })
  const ctx = as(t, manager)
  const assignment = await world.assignment()
  const own = await make.submission({ activity_id: assignment.id, user_id: manager.id, status: 'submitted' })

  expect(await rights.activity.participate(ctx, assignment)).toBe('yes')
  expect(await rights.submission.mark(ctx, await world.submission('submitted'))).toBe('yes')
  for (const ask of [rights.submission.mark, rights.submission.reopen, rights.submission.extend]) expect(await ask(ctx, own)).not.toBe('yes')
  expect(await rights.quizAttempt.mark(ctx, await make.quizAttempt({ activity_id: (await world.quiz()).id, user_id: manager.id, status: 'submitted' }))).not.toBe('yes')
  expect(await rights.grade.update(ctx, await world.gradeItem(), manager.id)).not.toBe('yes')
})

test('a teacher who tries out a role has the rights of that role, in this course and this session only', async () => {
  const world = await makeWorld()
  const { t, make, course, people } = world
  const other = await make.course()
  await make.enrolment({ course_id: other.id, user_id: people.teacher.id, role: 'teacher' })
  const hidden = await world.page({ is_visible: false })
  const assignment = await world.assignment()

  await startSwitch(await inSession(t, people.teacher), course, 'student')
  const asStudent = await inSession(t, people.teacher)
  expect(await roleIn(asStudent, course)).toBe('student')
  expect(await canTeach(asStudent, course)).toBe(false)
  expect(await learnsIn(asStudent, course)).toBe(true)
  expect(await rights.activity.view(asStudent, hidden)).toBe('missing')
  // Nothing of the trial may land among the work of the students.
  expect(await rights.activity.participate(asStudent, assignment)).not.toBe('yes')
  expect(await rights.course.switchRole(asStudent, course)).toBe('yes')
  expect(await canTeach(asStudent, other)).toBe(true)
  expect(await canTeach(as(t, people.teacher), course)).toBe(true)

  await stopSwitch(asStudent, course)
  expect(await canTeach(await inSession(t, people.teacher), course)).toBe(true)
  expect((await t.db.selectFrom('audit_events').select('name').where('name', '=', 'role.switched').execute()).length).toBe(1)
})

test('trying out a role takes rights away and never gives any', async () => {
  const { t, course, people } = await makeWorld()
  await startSwitch(await inSession(t, people.manager), course, 'assistant')
  const manager = await inSession(t, people.manager)
  expect(await canTeach(manager, course)).toBe(false)
  expect(await canMark(manager, course)).toBe(true)

  await startSwitch(await inSession(t, people.student), course, 'assistant')
  const student = await inSession(t, people.student)
  expect(await canMark(student, course)).toBe(false)
  expect(await roleIn(student, course)).toBe('student')
})

test('a guest reads the course and does nothing in it', async () => {
  const world = await makeWorld()
  const { t, make, course, people } = world
  const page = await world.page()
  const assignment = await world.assignment()
  expect(await rights.course.view(as(t, people.other), course)).not.toBe('yes')

  await make.enrolmentMethod({ course_id: course.id, type: 'guest', settings: encrypt('{}') })
  await t.db.insertInto('settings').values({ key: 'allow_guest_access', value: 'true' }).execute()
  const guest = as(t, people.other)
  expect(await rights.course.view(guest, course)).toBe('yes')
  expect(await rights.activity.view(guest, page)).toBe('yes')
  expect(await rights.activity.participate(guest, assignment)).not.toBe('yes')
  expect(await rights.course.seeParticipants(guest, course)).not.toBe('yes')
  expect(await rights.course.viewOwnGrades(guest, course)).not.toBe('yes')
})

test('a guest password opens the course for one session, until the password changes', async () => {
  const { t, make, course, people } = await makeWorld()
  const setPassword = (password: string) =>
    t.db
      .updateTable('enrolment_methods')
      .set({ settings: encrypt(JSON.stringify({ password })) })
      .where('course_id', '=', course.id)
      .execute()
  await make.enrolmentMethod({ course_id: course.id, type: 'guest' })
  await setPassword('open sesame')
  await t.db.insertInto('settings').values({ key: 'allow_guest_access', value: 'true' }).execute()

  expect(await guests.readsAsGuest(await inSession(t, people.other), course)).toBe(false)
  await guests.unlockForGuest(await inSession(t, people.other), course)
  expect(await guests.readsAsGuest(await inSession(t, people.other), course)).toBe(true)
  expect(await guests.readsAsGuest(await inSession(t, people.other, 'another-session'), course)).toBe(false)
  await setPassword('another word')
  expect(await guests.readsAsGuest(await inSession(t, people.other), course)).toBe(false)
})

test('asking about a long list takes no more questions to the database than about a short one', async () => {
  const world = await makeWorld()
  const { t, make, student } = world
  const posts: Row<'posts'>[] = []
  for (let count = 0; count < 12; count++) posts.push(await world.reply(await make.user()))
  const work: Row<'submissions'>[] = []
  for (let count = 0; count < 12; count++) work.push(await world.submission('submitted'))

  let queries = 0
  const db = t.db.withPlugin({
    transformQuery: ({ node }) => {
      queries += 1
      return node
    },
    transformResult: async ({ result }) => result,
  })
  const cost = async (ask: (ctx: Context) => Promise<unknown[]>, user: Row<'users'>, expected: number) => {
    queries = 0
    expect(await ask({ ...as(t, user), db })).toHaveLength(expected)
    return queries
  }

  for (const user of [student, world.people.assistant]) {
    const ofPosts = (many: number) => cost((ctx) => onlyAllowed(posts.slice(0, many), (post) => rights.post.view(ctx, post)), user, many)
    const ofWork = (many: number) => cost((ctx) => onlyAllowed(work.slice(0, many), (one) => rights.submission.view(ctx, one)), user, many)
    expect(await ofPosts(12)).toBe(await ofPosts(2))
    expect(await ofWork(12)).toBe(await ofWork(2))
  }
})
