import type { ActivityInput } from '../../shared/course.ts'
import { type Kit, makeKit } from '../kit/index.ts'

/** One course with one person of every kind, and the form of an activity as the browser sends it. */
export async function makeScene() {
  const t: Kit = await makeKit()
  const course = await t.make.course({ code: 'AS1' })
  const section = await t.make.section({ course_id: course.id })
  const people = await t.everybody(course)
  const reload = ({ id }: { id: number }) => t.db.selectFrom('activities').selectAll().where('id', '=', id).executeTakeFirstOrThrow()

  /** A whole form, so that a test only says what it is about. */
  const empty = { intro: null, grouping_id: null, opens_at: null, due_at: null, closes_at: null, expected_completion_at: null }
  const form = (settings: Record<string, unknown>, given: Partial<ActivityInput> = {}) => ({ title: 'Tides', section_id: section.id, ...empty, ...given, settings })
  const add = async (type: string, settings: Record<string, unknown>, given?: Partial<ActivityInput>) =>
    reload(await t.as(people.teacher).content.create({ courseId: course.id, type, ...form(settings, given) }))

  return { t, course, section, ...people, form, add, reload }
}
export type Scene = Awaited<ReturnType<typeof makeScene>>

/** What the browser gets when something in the form is wrong: field to message. */
export const wrong = (fields: Record<string, string>) => ({ cause: { fields } })
export const status = (code: 'FORBIDDEN' | 'NOT_FOUND') => ({ code })

export const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
