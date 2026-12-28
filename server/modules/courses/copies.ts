import { sql } from 'kysely'
import { z } from 'zod'
import type { CopyForm, CopyStatus } from '../../../shared/courses.ts'
import type { Course } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { defineJob, enqueue } from '../../core/jobs.ts'
import { type NoticeType, notify } from '../../core/notify.ts'
import { userColumns } from '../../core/session.ts'
import { oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { allow, asPerson, onlyAllowed, course as rights } from '../../rights/index.ts'
import { enrol } from '../people/enrolments.ts'
import { options } from './categories.ts'
import { copyRows } from './copy-rows.ts'
import { createCourse } from './courses.ts'

/** A new course with the content of another one and without its people. The worker makes it: with many files it takes long. */

/** course_copies.settings. Noodle 1 has the same, with other titles in `check`: what it hid until somebody looked at it. */
type Settings = Omit<CopyForm, 'starts_at' | 'ends_at'> & { starts_at: string | null; ends_at: string | null; left_out?: string[]; check?: string[]; import?: true }

export async function readCopyForm(ctx: PersonContext, course: Course) {
  const values: CopyForm = {
    title: `${course.title.slice(0, 180)} (copy)`,
    code: `${course.code.slice(0, 45)}-copy`,
    category_id: course.category_id,
    is_published: false,
    starts_at: (await time.forInput(ctx, course.starts_at)) || null,
    ends_at: (await time.forInput(ctx, course.ends_at)) || null,
  }
  return { code: course.code, categories: await options(ctx), values }
}

/** The latest copies of this course, whoever asked for them. */
export async function listCopies(ctx: PersonContext, course: Course) {
  const rows = await ctx.db
    .selectFrom('course_copies')
    .innerJoin('users', 'users.id', 'course_copies.user_id')
    .leftJoin('courses as target', (join) => join.onRef('target.id', '=', 'course_copies.target_id').on('target.deleted_at', 'is', null))
    .select(['course_copies.id', 'course_copies.status', 'course_copies.settings', 'course_copies.created_at', 'users.name as by', 'target.id as course_id', 'target.title'])
    .where('course_copies.source_id', '=', course.id)
    // An import is a row here, too.
    .where(sql<boolean>`course_copies.settings::jsonb -> 'import' is null`)
    .orderBy('course_copies.id', 'desc')
    .limit(20)
    .execute()
  return rows.map(({ settings, status, title, ...row }) => {
    const { title: wanted, left_out = [], check = [] } = settings as Settings
    return { ...row, status: status as CopyStatus, title: title ?? wanted, leftOut: left_out, hidden: check }
  })
}

export async function startCopy(ctx: PersonContext, course: Course, form: CopyForm): Promise<{ id: number }> {
  const [category, taken] = await Promise.all([
    ctx.db
      .selectFrom('categories')
      .select('id')
      .where('id', '=', form.category_id ?? 0)
      .executeTakeFirst(),
    ctx.db.selectFrom('courses').select('id').where('code', '=', form.code).executeTakeFirst(),
  ])
  if (!category) fieldErrors({ category_id: 'Choose a category.' })
  if (taken) fieldErrors({ code: 'Another course uses this short name. Deleted courses keep theirs.' })
  const [starts_at, ends_at] = [await time.toUtc(ctx, form.starts_at, 'starts_at'), await time.toUtc(ctx, form.ends_at, 'ends_at')]
  const settings: Settings = { ...form, starts_at: starts_at?.toISOString() ?? null, ends_at: ends_at?.toISOString() ?? null }

  return inTransaction(ctx, async (ctx) => {
    const copy = await addRow(ctx, course.id, null, settings)
    await audit(ctx, 'course.copy_started', { subject: ['course', course.id], courseId: course.id, data: { code: form.code } })
    await enqueue(ctx, 'courses.copy', { copyId: copy.id })
    return copy
  })
}

// ---- What a copy and an import share

export const addRow = (ctx: PersonContext, source_id: number, target_id: number | null, settings: Record<string, unknown>): Promise<{ id: number }> =>
  ctx.db
    .insertInto('course_copies')
    .values({ source_id, target_id, user_id: ctx.user.id, settings: JSON.stringify(settings), created_at: new Date(), updated_at: new Date() })
    .returning('id')
    .executeTakeFirstOrThrow()

export const changeRow = (ctx: Context, id: number, { settings, ...change }: { status: CopyStatus; target_id?: number; settings?: Record<string, unknown> }) =>
  ctx.db
    .updateTable('course_copies')
    .set({ ...change, ...(settings && { settings: JSON.stringify(settings) }), updated_at: new Date() })
    .where('id', '=', id)
    .execute()

/** The worker does it as the person who asked, so what they may no longer do, it does not do either. */
export async function asker(ctx: Context, userId: number): Promise<Context> {
  const user = await ctx.db.selectFrom('users').select(userColumns).where('id', '=', userId).where('suspended_at', 'is', null).executeTakeFirst()
  return asPerson(ctx, found(user))
}

export const openCourse = async (ctx: Context, id: number): Promise<Course> =>
  found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', id).where('deleted_at', 'is', null).executeTakeFirst())

// ---- The worker

export const copyJob = defineJob({
  name: 'courses.copy',
  data: z.object({ copyId: z.number() }),
  tries: 1,
  minutes: 30,
  async run(system, { copyId }) {
    const copy = found(await system.db.selectFrom('course_copies').selectAll().where('id', '=', copyId).executeTakeFirst())
    const ctx = await asker(system, copy.user_id)
    allow(await rights.copy(ctx, await openCourse(ctx, copy.source_id)))
    await changeRow(ctx, copyId, { status: 'running' })

    await inTransaction(ctx, async (ctx) => {
      // One moment in time, although people keep working in the course.
      await sql`set transaction isolation level repeatable read`.execute(ctx.db)
      const source = await openCourse(ctx, copy.source_id)
      const settings = copy.settings as Settings
      const { id: _, created_at, updated_at, ...same } = source
      const course = await createCourse(ctx, {
        ...same,
        title: settings.title,
        code: settings.code,
        category_id: settings.category_id ?? source.category_id,
        is_published: settings.is_published,
        starts_at: settings.starts_at === null ? null : new Date(settings.starts_at),
        ends_at: settings.ends_at === null ? null : new Date(settings.ends_at),
        id_number: null,
        self_enrolment: false,
        enrolment_key: null,
        hidden_by_category: false,
        // These lead to rows that are not there yet. copyRows() fills them.
        default_grouping_id: null,
        format_options: null,
        completion_criteria: null,
      })
      const leftOut = await copyRows(ctx, source, course, copy.user_id)
      await enrol(ctx, course, [copy.user_id], 'teacher')
      await audit(ctx, 'course.copied', { subject: ['course', course.id], courseId: course.id, data: { from: source.code, title: course.title } })
      await changeRow(ctx, copyId, { status: 'complete', target_id: course.id, settings: { ...settings, left_out: leftOut } })
      const title = `The copy ${course.title} is ready`
      await notify(ctx, copy.user_id, {
        type: copiedNotice.key,
        title,
        url: `/courses/${course.id}`,
        courseId: course.id,
        data: { courseId: course.id },
        mail: {
          subject: title,
          lines: ['Check the dates of its activities before students see it. They are the same as in the original.'],
          button: 'Open the course',
        },
      })
    })
  },
  failed: (ctx, { copyId }) => changeRow(ctx, copyId, { status: 'failed' }),
})

export const copiedNotice: NoticeType = {
  key: 'course.copied',
  group: 'Course',
  label: 'A copy of a course you asked for is ready',
  staff: true,
  /** Not when the copy is gone again, or closed to them. */
  async still(ctx, userIds, { courseId }) {
    const course = await ctx.db.selectFrom('courses').selectAll().where('id', '=', Number(courseId)).where('deleted_at', 'is', null).executeTakeFirst()
    if (!course) return []
    const people = await ctx.db.selectFrom('users').select(userColumns).where('id', '=', oneOf(userIds)).execute()
    return (await onlyAllowed(people, (user) => rights.view(asPerson(ctx, user), course))).map((user) => user.id)
  },
}
