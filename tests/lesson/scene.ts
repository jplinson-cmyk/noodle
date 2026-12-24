import { type Activity, activityForm, changeActivity, createActivity } from '../../server/core/activities.ts'
import { type PersonContext, systemContext } from '../../server/core/context.ts'
import { addPage, pagesOf } from '../../server/modules/lesson/pages.ts'
import { activityInput } from '../../shared/course.ts'
import { type Given as Answer, type AnswerRow, blankRows, type LessonSettings, newRow, type PageForm, type PageType } from '../../shared/lesson.ts'
import { type Given, makeKit, type Row } from '../kit/index.ts'

/** A course with a teacher and a student, and short ways to make a lesson and to go through it. */
export async function makeScene() {
  const t = await makeKit()
  const course = await t.make.course({ completion_enabled: true, starts_at: null, ends_at: null })
  const section = await t.make.section({ course_id: course.id, title: 'Week one' })
  const teacher = await t.make.teacher(course)
  const student = await t.make.student(course)
  /** A new request of this person: nothing is remembered of the last one. */
  const as = (user: Row<'users'>): PersonContext => ({ ...systemContext(t.db), user }) as PersonContext
  const form = (values: object, settings: object) => activityInput.parse({ title: 'Reefs', section_id: section.id, ...values, settings })

  /** Without "right" or "wrong" after an answer, so one press leads to the next page. */
  const lesson = (settings: Partial<LessonSettings> = {}, values: object = {}) =>
    createActivity(as(teacher), course.id, 'lesson', form(values, { default_feedback: false, ...settings }))

  async function edit(activity: Activity, settings: Partial<LessonSettings>, values: object = {}) {
    const ctx = as(teacher)
    const now = await t.db.selectFrom('activities').selectAll().where('id', '=', activity.id).executeTakeFirstOrThrow()
    const old = await activityForm(ctx, now)
    return changeActivity(ctx, now, activityInput.parse({ ...old, ...values, settings: { ...(old.settings as object), ...settings } }))
  }

  /** At the end of the lesson. */
  async function page(activity: Activity, type: PageType, title: string, rows?: Partial<AnswerRow>[], values: Partial<PageForm> = {}): Promise<number> {
    const answers = rows ? rows.map(newRow) : blankRows(type)
    const last = (await pagesOf(t.ctx, activity.id)).at(-1)
    return addPage(t.ctx, activity.id, last?.id ?? null, { type, title, body: `Text of ${title}`, in_menu: true, allows_several: false, answers, ...values })
  }
  /** Right is "r", wrong is "w". */
  const choice = (activity: Activity, title: string, right: Partial<AnswerRow> = {}, wrong: Partial<AnswerRow> = {}) =>
    page(activity, 'choice', title, [
      { id: 'r', text: `Right ${title}`, points: 1, jump: 'next', ...right },
      { id: 'w', text: `Wrong ${title}`, points: 0, jump: 'this', ...wrong },
    ])

  /** Starts it, or goes on. */
  async function play(activity: Activity, user: Row<'users'> = student, password = '') {
    const api = t.as(user).lesson
    const { attemptId } = await api.start({ activityId: activity.id, password })
    const at = { activityId: activity.id, attemptId }
    const now = await api.current({ activityId: activity.id })
    if (now?.attemptId !== attemptId) throw new Error('The lesson does not go on with the attempt that was started.')
    let view = now
    const onScreen = () => view.page?.id ?? 0
    return {
      at,
      get view() {
        return view
      },
      /** The title of the page on screen, or null at the end. */
      get title() {
        return view.page?.title ?? null
      },
      get pageId() {
        return onScreen()
      },
      async answer(given: Answer | null, pageId = onScreen()) {
        const answered = await api.answer({ ...at, pageId, given })
        view = answered.view
        return answered.result
      },
      async press(button: string, pageId = onScreen()) {
        view = (await api.press({ ...at, pageId, button })).view
      },
      async step(what: 'skip' | 'retry' | 'open', pageId = onScreen()) {
        view = (await api[what]({ ...at, pageId })).view
      },
      async end() {
        view = (await api.end(at)).view
      },
    }
  }

  const attempts = (activity: Activity) => t.db.selectFrom('lesson_attempts').selectAll().where('activity_id', '=', activity.id).orderBy('id').execute()

  return {
    ...{ t, db: t.db, make: t.make, course, section, teacher, student, as, lesson, edit, page, choice, play, attempts },
    set: (activity: Activity, values: Given<'lessons'>) => t.db.updateTable('lessons').set(values).where('activity_id', '=', activity.id).execute(),
    change: (activity: Activity, values: Given<'activities'>) =>
      t.db
        .updateTable('activities')
        .set(values as object)
        .where('id', '=', activity.id)
        .returningAll()
        .executeTakeFirstOrThrow(),
    answers: async (activity: Activity) =>
      (
        await t.db
          .selectFrom('lesson_answers')
          .innerJoin('lesson_attempts as a', 'a.id', 'lesson_attempt_id')
          .selectAll('lesson_answers')
          .where('a.activity_id', '=', activity.id)
          .orderBy('lesson_answers.id')
          .execute()
      ).filter((answer) => answer.max_points !== null),
    async grade(activity: Activity, user = student) {
      const row = await t.db
        .selectFrom('grades')
        .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
        .select('grades.points')
        .where('activity_id', '=', activity.id)
        .where('user_id', '=', user.id)
        .executeTakeFirst()
      return row?.points ?? null
    },
    async done(activity: Activity) {
      const rows = await t.db.selectFrom('activity_completions').select('user_id').where('activity_id', '=', activity.id).orderBy('user_id').execute()
      return rows.map((row) => row.user_id)
    },
  }
}
export type Scene = Awaited<ReturnType<typeof makeScene>>

/** The error of a form with these messages at its fields. */
export const wrong = (fields: Record<string, unknown>) => ({ code: 'BAD_REQUEST', cause: { fields } })
