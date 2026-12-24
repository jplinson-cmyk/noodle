import { expect } from 'vitest'
import type { FieldType, RecordSettings } from '../../shared/records.ts'
import { makeScene as makeCourse } from '../forums/scene.ts'
import type { Given, Row } from '../kit/index.ts'

export { gone, queriesOf, refused, wrong } from '../forums/scene.ts'

/** A form that the schema of the call itself refuses. */
export const refusedInput = (message: string) => ({ code: 'BAD_REQUEST', cause: { issues: [expect.objectContaining({ message })] } })

type Person = Row<'users'>
type Named = { id: number }
export const key = (field: Named) => `f${field.id}`

/** The smallest picture there is. */
export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** A course with a teacher and two students, and short ways to make a database and to add entries. */
export async function makeScene(values: Given<'courses'> = {}) {
  const { t, course, section, teacher, student, other, at, done } = await makeCourse(values)

  /** Already set up, as after the form of the teacher. */
  const database = (settings: Given<'record_sets'> = {}, activity: Given<'activities'> = {}) =>
    t.make.database({ course_id: course.id, section_id: section.id, title: 'Birds', ...activity }, settings)

  let position = 0
  const field = (activity: Named, name: string, type: FieldType = 'text', more: Partial<Row<'record_fields'>> = {}) =>
    t.make.recordField({ activity_id: activity.id, type, name, position: ++position, is_required: false, choices: null, description: null, ...more })

  /** What the entry form sends: every field of the database, empty unless it is given. */
  async function form(activity: Named, answers: Record<string, unknown> = {}, group: number | null = null) {
    const fields = await t.db.selectFrom('record_fields').selectAll().where('activity_id', '=', activity.id).where('deleted_at', 'is', null).execute()
    const isFile = (one: { type: string }) => one.type === 'file' || one.type === 'picture'
    const of = (some: typeof fields, empty: unknown) => Object.fromEntries(some.map((one) => [key(one), answers[key(one)] ?? empty]))
    return {
      group,
      values: of(
        fields.filter((one) => !isFile(one)),
        null,
      ),
      files: of(fields.filter(isFile), { upload: null, remove: false }),
    }
  }
  const save = async (user: Person, activity: Named, id: number | null, answers: Record<string, unknown> = {}, group: number | null = null) =>
    t.as(user).records.save({ activityId: activity.id, id, entry: await form(activity, answers, group) })
  /** The id of the new entry. */
  const add = async (user: Person, activity: Named, answers: Record<string, unknown> = {}, group: number | null = null): Promise<number> =>
    (await save(user, activity, null, answers, group)).id

  const upload = async (user: Person, name: string, content: string | Buffer) => ({ upload: await t.http(user).upload(name, content), remove: false })

  type Listing = Omit<Parameters<ReturnType<typeof t.as>['records']['list']>[0], 'activityId'>
  const list = (user: Person, activity: Named, input: Listing = {}) => t.as(user).records.list({ activityId: activity.id, ...input })
  /** The answers to one field in the order of the list. */
  const column = async (user: Person, activity: Named, of: Named, input: Listing = {}) => (await list(user, activity, input)).entries.map((entry) => entry.answers[key(of)])

  return {
    ...{ t, course, section, teacher, student, other, at, done },
    ...{ database, field, form, save, add, upload, list, column },
    single: (user: Person, activity: Named, id: number | null = null) => t.as(user).records.single({ activityId: activity.id, id }),
    row: (id: number) => t.db.selectFrom('records').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
    set: (activity: Named, values: Given<'record_sets'>) => t.db.updateTable('record_sets').set(values).where('activity_id', '=', activity.id).execute(),
    settings: async (activity: Named) => (await t.as(teacher).content.editForm({ activityId: activity.id })).values.settings as RecordSettings,
  }
}
export type Scene = Awaited<ReturnType<typeof makeScene>>
