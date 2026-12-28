import { randomInt } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Insertable } from 'kysely'
import type { Course } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { evaluateLater } from '../../core/completion.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { emit } from '../../core/module.ts'
import { decrypt, encrypt } from '../../core/secret.ts'
import type { DB } from '../../db/types.ts'
import { enrolment as enrolmentRights, isYes } from '../../rights/index.ts'
import { tellWaitingStudents } from '../people/enrolments.ts'
import { isHidden } from './categories.ts'

/** The only writer of courses. Callers ask for the right first. */

/** Columns as they are read, with the key as people type it. */
export type CourseValues = Partial<Omit<Course, 'id' | 'created_at' | 'updated_at' | 'deleted_at'>>

const toStore = ({ enrolment_key, format_options, completion_criteria, ...plain }: CourseValues) => ({
  ...plain,
  ...(enrolment_key !== undefined && { enrolment_key: enrolment_key === null ? null : encrypt(enrolment_key) }),
  ...(format_options !== undefined && { format_options: format_options === null ? null : JSON.stringify(format_options) }),
  ...(completion_criteria !== undefined && { completion_criteria: completion_criteria === null ? null : JSON.stringify(completion_criteria) }),
  updated_at: new Date(),
})

/** Two people who take one short name at the same moment: the second reads this, too. */
export async function freeCode<Value>(work: () => Promise<Value>): Promise<Value> {
  try {
    return await work()
  } catch (error) {
    if ((error as { constraint?: string }).constraint !== 'courses_code_unique') throw error
    return fieldErrors({ code: 'Another course uses this short name. Deleted courses keep theirs.' })
  }
}

/** A course in a hidden category stays a draft, however it got there, and is published again when the category is shown. */
async function followHidden(ctx: Context, course: Pick<Course, 'category_id' | 'is_published' | 'hidden_by_category'>): Promise<CourseValues> {
  if (!course.is_published && !course.hidden_by_category) return {}
  const hidden = await isHidden(ctx, course.category_id)
  if (hidden && course.is_published) return { is_published: false, hidden_by_category: true }
  if (!hidden && course.hidden_by_category) return { is_published: true, hidden_by_category: false }
  return {}
}

export async function createCourse(ctx: Context, values: CourseValues & Pick<Course, 'category_id' | 'title' | 'code'>): Promise<Course> {
  const hidden = await followHidden(ctx, { is_published: false, hidden_by_category: false, ...values })
  const row = { ...toStore({ ...values, ...hidden }), created_at: new Date() } as Insertable<DB['courses']>
  return freeCode(() => inTransaction(ctx, (ctx) => ctx.db.insertInto('courses').values(row).returningAll().executeTakeFirstOrThrow()))
}

/** Saves what is different and does what follows from it: the log, telling waiting students, checking who finished. */
export async function changeCourse(ctx: Context, id: number, values: CourseValues): Promise<Course> {
  return inTransaction(ctx, async (ctx) => {
    const old = found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', id).forUpdate().executeTakeFirst())
    const readable = { ...old, enrolment_key: old.enrolment_key === null ? null : decrypt(old.enrolment_key) }
    const wanted = { ...readable, ...values }
    const next: Course = { ...wanted, ...(await followHidden(ctx, wanted)) }
    const changed = (Object.keys(next) as (keyof CourseValues)[]).filter((name) => !isDeepStrictEqual(next[name], readable[name]))
    if (changed.length === 0) return old

    const only = (row: CourseValues, names: string[]) => Object.fromEntries(Object.entries(row).filter(([name]) => names.includes(name)))
    const course = await freeCode(() =>
      inTransaction(ctx, (ctx) =>
        ctx.db
          .updateTable('courses')
          .set(toStore(only(next, changed)))
          .where('id', '=', id)
          .returningAll()
          .executeTakeFirstOrThrow(),
      ),
    )
    ctx.memo.clear()

    // The key is a secret: that it changed is logged, never what it is.
    const logged = changed.filter((name) => name !== 'enrolment_key')
    await audit(ctx, 'course.updated', { subject: ['course', id], courseId: id, data: { changed, old: only(old, logged), new: only(course, logged) } })
    if (changed.includes('is_published') && course.is_published && course.deleted_at === null) await tellWaitingStudents(ctx, course)
    if ((changed.includes('completion_enabled') && course.completion_enabled) || changed.includes('completion_criteria')) await evaluateLater(ctx, id)
    await emit(ctx, 'course.changed', { courseId: id })
    return course
  })
}

/** Goes from every list. A site manager can bring it back. */
export async function removeCourse(ctx: Context, course: Pick<Course, 'id' | 'title'>): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    found(
      await ctx.db
        .updateTable('courses')
        .set({ deleted_at: new Date(), updated_at: new Date() })
        .where('id', '=', course.id)
        .where('deleted_at', 'is', null)
        .returning('id')
        .executeTakeFirst(),
    )
    ctx.memo.clear()
    await audit(ctx, 'course.deleted', { subject: ['course', course.id], courseId: course.id, data: { title: course.title } })
  })
}

export async function restoreCourse(ctx: Context, course: Pick<Course, 'id' | 'title'>): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    found(
      await ctx.db
        .updateTable('courses')
        .set({ deleted_at: null, updated_at: new Date() })
        .where('id', '=', course.id)
        .where('deleted_at', 'is not', null)
        .returning('id')
        .executeTakeFirst(),
    )
    ctx.memo.clear()
    await audit(ctx, 'course.restored', { subject: ['course', course.id], courseId: course.id, data: { title: course.title } })
    // Its category can have been hidden or shown while it was away.
    await changeCourse(ctx, course.id, {})
  })
}

// ---- Joining with a key

/** Without letters and digits that are easily taken for each other. */
const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const newKey = (): string => Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join('')

/** People can join with a new key; the old one stops working. */
export async function openSelfEnrolment(ctx: Context, courseId: number): Promise<void> {
  await inTransaction(ctx, async (ctx) => {
    await changeCourse(ctx, courseId, { self_enrolment: true, enrolment_key: newKey() })
    // The method on "Enrolment methods" goes on with it, unless that would let teachers back in whom only a site manager can.
    const method = await ctx.db
      .selectFrom('enrolment_methods')
      .selectAll()
      .where('course_id', '=', courseId)
      .where('type', '=', 'self')
      .where('enabled', '=', false)
      .executeTakeFirst()
    if (!method || !isYes(await enrolmentRights.changeMethod(ctx, method))) return
    await ctx.db.updateTable('enrolment_methods').set({ enabled: true, updated_at: new Date() }).where('id', '=', method.id).execute()
    await ctx.db.updateTable('enrolments').set({ method_enabled: true, updated_at: new Date() }).where('course_id', '=', courseId).where('method', '=', 'self').execute()
  })
}

export const closeSelfEnrolment = (ctx: Context, courseId: number): Promise<Course> => changeCourse(ctx, courseId, { self_enrolment: false, enrolment_key: null })
