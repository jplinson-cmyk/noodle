import { vi } from 'vitest'
import { encrypt } from '../../server/core/secret.ts'
import { type Settings, settings } from '../../server/core/settings.ts'
import type { CourseForm, ImportForm, ResetForm } from '../../shared/courses.ts'
import { type Given, type Kit, makeKit, type Row } from '../kit/index.ts'

/** Enough of a picture to be taken for one. */
export const png = Buffer.from('\x89PNG\r\n\x1a\n0000', 'latin1')
export const day = 86_400_000
export const inDays = (days: number) => new Date(Date.now() + days * day)
export const wrong = (fields: Record<string, unknown>) => ({ code: 'BAD_REQUEST', cause: { fields } })
export const notFound = { code: 'NOT_FOUND' }
export const forbidden = { code: 'FORBIDDEN' }

/** A course with a key, its teacher, a student, somebody outside and somebody who runs the site. */
export async function makeScene(given: Given<'courses'> = {}) {
  const t = await makeKit()
  const course = await t.make.course({ title: 'Marine Biology', code: 'BIO-101', ...given })
  return {
    t,
    course,
    courseId: course.id,
    teacher: await t.make.teacher(course, { name: 'Theo Teacher' }),
    student: await t.make.student(course, { name: 'Zoe Yang' }),
    outsider: await t.make.user({ name: 'Olga Outside' }),
    manager: await t.make.manager({ name: 'Mia Manager' }),
    read: (id = course.id) => t.db.selectFrom('courses').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
    change: (values: Given<'courses'>, id = course.id) =>
      t.db
        .updateTable('courses')
        .set({ ...values, ...(values.completion_criteria != null && { completion_criteria: JSON.stringify(values.completion_criteria) }) } as never)
        .where('id', '=', id)
        .execute(),
    enrolmentOf: (person: { id: number }, courseId = course.id) =>
      t.db.selectFrom('enrolments').selectAll().where('course_id', '=', courseId).where('user_id', '=', person.id).executeTakeFirst(),
    /** The settings of an enrolment method hold keys, so they are stored as a secret. */
    method: (type: 'self' | 'guest', options: Record<string, unknown> = {}, more: Given<'enrolment_methods'> = {}) =>
      t.make.enrolmentMethod({ course_id: course.id, type, enabled: true, settings: encrypt(JSON.stringify(options)), ...more }),
    setting: (values: Partial<Settings>) => settings.change(t.ctx, values),
    /** The names in the log about this course, the oldest first. */
    log: async (id = course.id) => (await t.db.selectFrom('audit_events').select('name').where('course_id', '=', id).orderBy('id').execute()).map((event) => event.name),
  }
}
export type Scene = Awaited<ReturnType<typeof makeScene>>

export const withKey = (key: string): Given<'courses'> => ({ self_enrolment: true, enrolment_key: encrypt(key) })

/** What the page "Edit course settings" would send back untouched, with these changes. */
export async function settingsOf({ t, courseId }: Pick<Scene, 't' | 'courseId'>, as: Row<'users'>, changes: Partial<CourseForm> = {}) {
  return { courseId, ...(await t.as(as).courses.form({ courseId })).values, ...changes }
}

export const reset = (choices: Partial<ResetForm>): ResetForm => ({ starts_at: null, ends_at: null, events: false, parts: [], types: [], roles: [], ...choices })

/** Goes through the import as the page does, with everything selected, and gives what the last step says. */
export async function runImport(t: Kit, as: Row<'users'>, from: { id: number }, to: { id: number }, changes: Partial<ImportForm> = {}) {
  const api = t.as(as).courses
  const { sections } = await api.importSource({ courseId: to.id, sourceId: from.id })
  const { id } = await api.import({
    courseId: to.id,
    sourceId: from.id,
    activities: true,
    names: true,
    visibility: true,
    groups: false,
    gradebook: false,
    sectionIds: sections.map((section) => section.value),
    activityIds: sections.flatMap((section) => section.activities.map((activity) => activity.value)),
    ...changes,
  })
  await t.jobs.all()
  return api.importResult({ courseId: to.id, importId: id })
}

/** How many times the work asks the database. */
export async function queriesOf(t: Kit, work: () => Promise<unknown>): Promise<number> {
  const spy = vi.spyOn(t.db.getExecutor().constructor.prototype as { executeQuery: () => unknown }, 'executeQuery')
  try {
    await work()
    return spy.mock.calls.length
  } finally {
    spy.mockRestore()
  }
}
