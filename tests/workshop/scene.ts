import { type Activity, activityForm, changeActivity, createActivity } from '../../server/core/activities.ts'
import { inTransaction, type PersonContext, systemContext } from '../../server/core/context.ts'
import { time } from '../../server/core/time.ts'
import { allocate } from '../../server/modules/workshop/allocation.ts'
import { assess } from '../../server/modules/workshop/grading.ts'
import { changePhase } from '../../server/modules/workshop/phases.ts'
import { save } from '../../server/modules/workshop/submissions.ts'
import { changeWorkshop, criteriaOf, placeOf, type Workshop } from '../../server/modules/workshop/workshop.ts'
import { activityInput } from '../../shared/course.ts'
import type { Phase, Settings } from '../../shared/workshop.ts'
import { type Given, makeKit, type Row } from '../kit/index.ts'

type User = Row<'users'>
type Dates = { due_at?: Date | null; submit_from?: Date | null; assess_from?: Date | null; assess_until?: Date | null }

/** So many days from now. */
export const inDays = (days: number): Date => new Date(Math.floor(Date.now() / 60_000) * 60_000 + days * 86_400_000)

/** A course with a teacher and two students, and short ways to run a workshop. */
export async function makeScene() {
  const t = await makeKit()
  const course = await t.make.course({ completion_enabled: true, starts_at: null, ends_at: null })
  const section = await t.make.section({ course_id: course.id, title: 'Week one' })
  const teacher = await t.make.teacher(course, { name: 'Tess Teacher' })
  const student = await t.make.student(course, { name: 'Ada First' })
  const classmate = await t.make.student(course, { name: 'Ben Second' })
  /** A new request of this person: nothing is remembered of the last one. */
  const as = (user: User) => ({ ...systemContext(t.db), user }) as PersonContext
  const at = async (dates: Dates) =>
    Object.fromEntries(await Promise.all(Object.entries(dates).map(async ([field, date]) => [field, (await time.forInput(as(teacher), date ?? null)) || null])))

  /** Made on the shared form, with two criteria of 10 points. */
  async function workshop(settings: Partial<Settings> = {}, { due_at, ...values }: Partial<Omit<Given<'activities'>, 'due_at'>> & Dates = {}, criteria = true): Promise<Activity> {
    const input = { title: 'Essay swap', section_id: section.id, intro: null, ...values, ...(await at({ due_at })), settings }
    const activity = await createActivity(as(teacher), course.id, 'workshop', activityInput.parse(input))
    if (criteria)
      for (const [position, description] of ['Clear structure', 'Good sources'].entries()) await t.make.workshopCriterion({ activity_id: activity.id, description, position })
    return activity
  }

  async function edit(activity: Activity, settings: Partial<Settings>, values: object = {}): Promise<Activity> {
    const now = await t.db.selectFrom('activities').selectAll().where('id', '=', activity.id).executeTakeFirstOrThrow()
    const old = await activityForm(as(teacher), now)
    return changeActivity(as(teacher), now, activityInput.parse({ ...old, ...values, settings: { ...(old.settings as object), ...settings } }))
  }

  const place = (activity: Activity) => placeOf(t.ctx, activity.id)
  const submissions = (activity: Activity) => t.db.selectFrom('workshop_submissions').selectAll().where('activity_id', '=', activity.id).orderBy('id').execute()

  async function write(activity: Activity, user: User, title: string, example: boolean) {
    const own = example ? null : ((await submissions(activity)).find((one) => one.user_id === user.id && one.example_number === 0) ?? null)
    return save(as(user), await place(activity), own, { title, body: `Text of ${title}`, uploads: [], removed: [] }, example)
  }
  const submit = (activity: Activity, user: User, title = 'My essay') => write(activity, user, title, false)

  /** points: one for each criterion. On an example, staff make the reference. */
  async function review(activity: Activity, work: Row<'workshop_submissions'>, by: User, points: number[]): Promise<void> {
    if (work.example_number === 0) await allocate(t.ctx, await place(activity), work, by.id)
    const criteria = await criteriaOf(t.ctx, activity.id)
    const answers = Object.fromEntries(criteria.map(({ id }, index) => [id, { points: points[index] ?? null, level: null, comment: null }]))
    await assess(as(by), await place(activity), work, { answers, feedback: null }, work.example_number > 0 && by.id === teacher.id)
  }

  const assessments = (work: { id: number }) => t.db.selectFrom('workshop_assessments').selectAll().where('workshop_submission_id', '=', work.id).orderBy('id').execute()

  return {
    ...{ t, db: t.db, make: t.make, course, section, teacher, student, classmate, as, at, workshop, edit, place, submissions, submit, review, assessments },
    /** Sets the clock. Nobody is logged out for doing nothing in the meantime. */
    async travel(moment: Date) {
      await t.at(moment)
      await t.db
        .updateTable('sessions')
        .set({ last_activity: Math.floor(moment.getTime() / 1000) })
        .execute()
    },
    example: (activity: Activity, title = 'Model essay') => write(activity, teacher, title, true),
    member: (name: string) => t.make.student(course, { name }),
    phase: (activity: Activity, to: Phase) => inTransaction(systemContext(t.db), async (ctx) => changePhase(ctx, await placeOf(ctx, activity.id, 'change'), to)),
    workshopOf: async (activity: Activity): Promise<Workshop> => (await place(activity)).workshop,
    set: (activity: Activity, values: Parameters<typeof changeWorkshop>[2]) => changeWorkshop(t.ctx, activity.id, values),
    change: (activity: Activity, values: Given<'activities'>) =>
      t.db
        .updateTable('activities')
        .set(values as object)
        .where('id', '=', activity.id)
        .execute(),
    criteria: (activity: Activity) => criteriaOf(t.ctx, activity.id),
    allocate: async (activity: Activity, work: { id: number }, by: User) => allocate(t.ctx, await place(activity), work, by.id),
    /** Answers with these points for each criterion, as the page sends them. */
    answers: async (activity: Activity, points: (number | null)[]) =>
      Object.fromEntries((await criteriaOf(t.ctx, activity.id)).map(({ id }, index) => [id, { points: points[index] ?? null, comment: '' }])),
    /** Both marks in the gradebook. */
    async marks(activity: Activity, user: User): Promise<{ submission: number | null; assessment: number | null }> {
      const second = (await place(activity)).workshop.assessment_item_id
      const rows = await t.db
        .selectFrom('grades')
        .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
        .select(['grade_items.id', 'activity_id', 'grades.points'])
        .where('user_id', '=', user.id)
        .execute()
      return { submission: rows.find((row) => row.activity_id === activity.id)?.points ?? null, assessment: rows.find((row) => row.id === second)?.points ?? null }
    },
    item: (activity: Activity) => t.db.selectFrom('grade_items').selectAll().where('activity_id', '=', activity.id).executeTakeFirstOrThrow(),
    second: async (activity: Activity) =>
      t.db
        .selectFrom('grade_items')
        .selectAll()
        .where('id', '=', (await place(activity)).workshop.assessment_item_id ?? 0)
        .executeTakeFirst(),
  }
}
export type Scene = Awaited<ReturnType<typeof makeScene>>

/** The error of a form with these messages at its fields. */
export const wrong = (fields: Record<string, unknown>) => ({ code: 'BAD_REQUEST', cause: { fields } })
export const refused = (message?: string) => (message ? { code: 'FORBIDDEN', message } : { code: 'FORBIDDEN' })
export const notFound = { code: 'NOT_FOUND' }
