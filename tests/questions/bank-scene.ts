import { expect, vi } from 'vitest'
import { add, defaultFor } from '../../server/modules/questions/bank.ts'
import type { QuestionType } from '../../shared/questions.ts'
import { bankFilter } from '../../shared/questions-pages.ts'
import { type Kit, makeKit } from '../kit/index.ts'
import { type Fields, type FormName, forms, versionOf } from './scene.ts'

/** A course with a teacher and an empty bank. */
export async function openBank() {
  const t = await makeKit()
  const course = await t.make.course()
  const teacher = await t.make.teacher(course)
  const category = await defaultFor(t.ctx, course.id)

  /** A question saved by the teacher. */
  const question = async (type: QuestionType, fields: Fields = {}, given: { category_id?: number; status?: string; tags?: string[] } = {}): Promise<number> =>
    (await add(t.ctx, [{ category_id: category, version: versionOf(type, fields), ...given }], teacher.id))[0] as number

  return {
    t,
    course,
    teacher,
    /** The id of the default category. */
    category,
    question,
    /** One of the examples in scene.ts. */
    example: (name: FormName, fields: Fields = {}, given = {}) => question(forms[name][0], { ...forms[name][1], ...fields }, given),
    /** The latest version of every question, in the order they were made. */
    versions: (after = 0) =>
      t.db
        .selectFrom('questions as q')
        .innerJoin('question_versions as v', 'v.question_id', 'q.id')
        .innerJoin('question_categories as c', 'c.id', 'q.category_id')
        .selectAll('v')
        .select(['q.id as question_id', 'q.type as kept_type', 'q.category_id', 'q.status', 'q.id_number', 'c.name as category', 'c.parent_id as above'])
        .where('q.id', '>', after)
        .where('q.deleted_at', 'is', null)
        .distinctOn('q.id')
        .orderBy('q.id')
        .orderBy('v.number', 'desc')
        .execute(),
    tagsOf: async (id: number) => (await t.db.selectFrom('question_tags').select('tag').where('question_id', '=', id).orderBy('id').execute()).map((one) => one.tag),
  }
}
export type Bank = Awaited<ReturnType<typeof openBank>>

/** The filter of the bank with nothing chosen but this. */
export const only = (chosen: Partial<ReturnType<typeof bankFilter.parse>> = {}) => ({ ...bankFilter.parse({ sort: 'name', desc: false }), ...chosen })

export const wrong = (fields: Record<string, unknown>) => ({ code: 'BAD_REQUEST', cause: { fields } })
export const notFound = { code: 'NOT_FOUND' }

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

/** Every one of these calls is refused with a 404. */
export async function expectMissing(...calls: (() => Promise<unknown>)[]): Promise<void> {
  for (const call of calls) await expect(call(), call.toString()).rejects.toMatchObject(notFound)
}
