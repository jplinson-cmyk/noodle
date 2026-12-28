import type { inferRouterInputs } from '@trpc/server'
import { settings } from '../../server/core/settings.ts'
import type { peopleRouter } from '../../server/modules/people/router.ts'
import { type Given, makeKit, type Row } from '../kit/index.ts'

export { queries, refused, typed, wrong } from '../assignments/class.ts'

type Input = inferRouterInputs<typeof peopleRouter>
export type User = Row<'users'>
export type Class = Awaited<ReturnType<typeof makeClass>>
export type SelfForm = Input['saveSelf']['form']

export const day = 86_400_000
/** From the clock of the test. */
export const inDays = (days: number) => new Date(Date.now() + days * day)
/** What "Self enrolment" starts with. */
export const selfForm: SelfForm = {
  name: '',
  enabled: true,
  allow_new: true,
  key: 'letmein1',
  keyless: false,
  group_keys: false,
  duration_days: null,
  notify: 'no',
  notify_days: 1,
  opens_at: '',
  closes_at: '',
  max_people: 0,
  welcome: true,
  welcome_text: '',
}

/** A course with a teacher and one student, somebody outside, and the calls that most tests make. */
export async function makeClass(given: Given<'courses'> = {}) {
  const t = await makeKit()
  const course = await t.make.course({ title: 'Marine Biology', code: 'BIO 101', ...given })
  const courseId = course.id
  const teacher = await t.make.teacher(course, { name: 'Theo Teacher' })
  const student = await t.make.student(course, { name: 'Zoe Yang' })
  const outsider = await t.make.user({ name: 'Olga Outside', email: 'olga@example.test' })
  const enrolmentOf = (person: { id: number }) =>
    t.db.selectFrom('enrolments').selectAll().where('course_id', '=', courseId).where('user_id', '=', person.id).executeTakeFirstOrThrow()

  return {
    t,
    course,
    courseId,
    teacher,
    student,
    outsider,
    enrolmentOf,
    as: (user: User) => t.as(user).people,
    set: (person: { id: number }, values: Given<'enrolments'>) =>
      t.db
        .updateTable('enrolments')
        .set(values as object)
        .where('course_id', '=', courseId)
        .where('user_id', '=', person.id)
        .execute(),
    setting: async (name: 'students_see_participants' | 'messaging_enabled' | 'allow_guest_access', value: boolean) =>
      settings.change(await t.ctxOf(await t.make.administrator()), { [name]: value }),
    /** A student with this name, and what is special about the enrolment. */
    async named(name: string, enrolment: Given<'enrolments'> = {}, user: Given<'users'> = {}) {
      const person = await t.make.user({ name, ...user })
      await t.make.enrolment({ course_id: courseId, user_id: person.id, ...enrolment })
      return person
    },
    list: (user: User, filters: Partial<Input['participants']> = {}) => t.as(user).people.participants({ courseId, ...filters }),
    names: async (user: User, filters: Partial<Input['participants']> = {}) => (await t.as(user).people.participants({ courseId, ...filters })).people.map((one) => one.name),
    /** What the course still says to somebody: yes, no or missing. */
    opens: async (user: User) => {
      try {
        await t.as(user).people.standing({ courseId })
        return true
      } catch {
        return false
      }
    },
    saveSelf: (form: Partial<SelfForm> = {}, user: User = teacher) => t.as(user).people.saveSelf({ courseId, form: { ...selfForm, ...form } }),
    join: (user: User, key = '') => t.as(user).courses.join({ courseId, key }),
    audited: (name: string) => t.db.selectFrom('audit_events').selectAll().where('name', '=', name).orderBy('id').execute(),
  }
}
