import { type Activity, activityForm, activityType, changeActivity, createActivity } from '../../server/core/activities.ts'
import { type PersonContext, systemContext } from '../../server/core/context.ts'
import { activityInput } from '../../shared/course.ts'
import type { FeedbackSettings, Given, Item, ItemType } from '../../shared/feedback.ts'
import { makeKit, type Row } from '../kit/index.ts'

type User = Row<'users'>

export const paces = [
  { id: 'a', text: 'Too slow', value: 1 },
  { id: 'b', text: 'Just right', value: 3 },
]

/** A course with a teacher and a student, and short ways to make a survey and to answer it. */
export async function makeScene() {
  const t = await makeKit()
  const course = await t.make.course({ title: 'Astronomy', completion_enabled: true, starts_at: null, ends_at: null })
  const section = await t.make.section({ course_id: course.id, title: 'Week one' })
  const teacher = await t.make.teacher(course, { name: 'Tess Teacher' })
  const student = await t.make.student(course, { name: 'Ada First' })
  /** A new request of this person: nothing is remembered of the last one. */
  const as = (user: User): PersonContext => ({ ...systemContext(t.db), user }) as PersonContext

  const survey = (settings: Partial<FeedbackSettings> = {}, values: object = {}): Promise<Activity> =>
    createActivity(as(teacher), course.id, 'feedback', activityInput.parse({ title: 'How is it going?', section_id: section.id, ...values, settings }))

  async function edit(activity: Activity, settings: Partial<FeedbackSettings>, values: object = {}) {
    const now = await t.db.selectFrom('activities').selectAll().where('id', '=', activity.id).executeTakeFirstOrThrow()
    const old = await activityForm(as(teacher), now)
    return changeActivity(as(teacher), now, activityInput.parse({ ...old, ...values, settings: { ...(old.settings as object), ...settings } }))
  }

  const item = async ({ id }: Activity, type: ItemType, values: Partial<Pick<Item, 'prompt' | 'label' | 'is_required'>> & { options?: object } = {}): Promise<number> =>
    (await t.make.feedbackItem({ activity_id: id, type, prompt: `A ${type} question`, ...values } as never)).id
  const rated = (activity: Activity, is_required = false) =>
    item(activity, 'rated', { prompt: 'How was the pace?', is_required, options: { style: 'radio', horizontal: false, choices: paces } })

  const responses = ({ id }: Activity) => t.db.selectFrom('feedback_responses').selectAll().where('activity_id', '=', id).orderBy('id').execute()

  return {
    ...{ t, db: t.db, make: t.make, course, section, teacher, student, as, survey, edit, item, rated, responses },
    type: activityType('feedback'),
    member: (name: string) => t.make.student(course, { name }),
    items: async ({ id }: Activity) => (await t.as(teacher).feedback.questions({ activityId: id })).items,
    /** What is stored, by question. */
    async values(responseId: number) {
      const rows = await t.db.selectFrom('feedback_answers').select(['feedback_item_id', 'value']).where('feedback_response_id', '=', responseId).execute()
      return Object.fromEntries(rows.map((row) => [row.feedback_item_id, row.value]))
    },
    /** Fills in the form and sends it, under the promise that holds now. Gives the response. */
    async answer(activity: Activity, user: User, answers: Record<number, Given>) {
      const api = t.as(user).feedback
      const { anonymous } = await api.form({ activityId: activity.id })
      await api.send({ activityId: activity.id, anonymous, answers })
      return (await responses(activity)).at(-1) as Row<'feedback_responses'>
    },
  }
}
export type Scene = Awaited<ReturnType<typeof makeScene>>

/** A form that was refused: await expect(...).rejects.toMatchObject(wrong({ title: '...' })) */
export const wrong = (fields: Record<string, string>) => ({ code: 'BAD_REQUEST', cause: { fields } })
/** The same, for what the schema of the form refuses. */
export const invalid = (path: string, message: string) => ({
  code: 'BAD_REQUEST',
  cause: { issues: [{ path: path.split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part)), message }] },
})
