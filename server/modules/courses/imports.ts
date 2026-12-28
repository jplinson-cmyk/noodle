import { z } from 'zod'
import { sectionTitle } from '../../../shared/course.ts'
import { type CopyStatus, type ImportForm, type ImportResult, importForm } from '../../../shared/courses.ts'
import { type Course, places } from '../../core/activities.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { defineJob, enqueue } from '../../core/jobs.ts'
import { contains } from '../../core/text.ts'
import { time } from '../../core/time.ts'
import { allow, currentEnrolments, managesSite, course as rights } from '../../rights/index.ts'
import { addRow, asker, changeRow, openCourse } from './copies.ts'
import { importContent } from './import-content.ts'

/** The page "Import". The worker does the work: with many files it takes long. Callers ask for the right in the course that receives it. */

const most = 50

/** The courses this person teaches, or all of them for who runs the site. */
export async function listSources(ctx: PersonContext, course: Course, search: string) {
  let query = ctx.db.selectFrom('courses').select(['id', 'code', 'title']).where('deleted_at', 'is', null).where('id', '!=', course.id)
  if (!managesSite(ctx.user)) {
    query = query.where('id', 'in', currentEnrolments(ctx).select('enrolments.course_id').where('enrolments.user_id', '=', ctx.user.id).where('enrolments.role', '=', 'teacher'))
  }
  if (search.trim() !== '') query = query.where((e) => e.or([contains<'courses'>('title', search.trim())(e), contains<'courses'>('code', search.trim())(e)]))
  return {
    code: course.code,
    title: course.title,
    most,
    courses: await query.orderBy('title').orderBy('id').limit(most).execute(),
  }
}

/** Any course but this one that the person teaches. The number comes from the browser. */
async function sourceFor(ctx: PersonContext, course: Course, sourceId: number): Promise<Course> {
  const source = found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', sourceId).where('id', '!=', course.id).where('deleted_at', 'is', null).executeTakeFirst())
  allow(await rights.update(ctx, source))
  return source
}

/** What there is to choose. What is in a subsection goes with it. */
export async function readSource(ctx: PersonContext, course: Course, sourceId: number) {
  const source = await sourceFor(ctx, course, sourceId)
  const [sections, activities, zone] = await Promise.all([
    places(ctx, source.id, 'page'),
    ctx.db
      .selectFrom('activities')
      .select(['id', 'title', 'section_id'])
      .where('course_id', '=', source.id)
      .where('deleted_at', 'is', null)
      .orderBy('position')
      .orderBy('id')
      .execute(),
    time.zoneOf(ctx),
  ])
  return {
    id: source.id,
    code: source.code,
    title: source.title,
    sections: sections
      .filter((section) => section.parent_activity_id === null)
      .map((section) => ({
        value: section.id,
        label: sectionTitle(section, source, zone),
        activities: activities.filter((activity) => activity.section_id === section.id).map(({ id, title }) => ({ value: id, label: title })),
      })),
  }
}

type Settings = ImportForm & { import: true; result?: ImportResult }

export async function startImport(ctx: PersonContext, course: Course, form: ImportForm): Promise<{ id: number }> {
  const { sections } = await readSource(ctx, course, form.sourceId)
  if (!sections.some((section) => form.sectionIds.includes(section.value))) fieldErrors({ sectionIds: 'Choose at least one section.' })
  return inTransaction(ctx, async (ctx) => {
    const row = await addRow(ctx, form.sourceId, course.id, { ...form, import: true } satisfies Settings)
    await enqueue(ctx, 'courses.import', { importId: row.id })
    return row
  })
}

/** One the person started themselves, into this course. */
export async function readImport(ctx: PersonContext, course: Course, id: number) {
  const row = found(
    await ctx.db
      .selectFrom('course_copies')
      .select(['status', 'settings'])
      .where('id', '=', id)
      .where('target_id', '=', course.id)
      .where('user_id', '=', ctx.user.id)
      .executeTakeFirst(),
  )
  return { status: row.status as CopyStatus, result: (row.settings as Settings).result ?? null }
}

export const importJob = defineJob({
  name: 'courses.import',
  data: z.object({ importId: z.number() }),
  tries: 1,
  minutes: 30,
  async run(system: Context, { importId }) {
    const row = found(await system.db.selectFrom('course_copies').selectAll().where('id', '=', importId).executeTakeFirst())
    const ctx = await asker(system, row.user_id)
    const [from, to] = [await openCourse(ctx, row.source_id), await openCourse(ctx, row.target_id ?? 0)]
    // They may have lost the right while this waited.
    allow(await rights.update(ctx, from))
    allow(await rights.update(ctx, to))
    await changeRow(ctx, importId, { status: 'running' })
    const settings = row.settings as Settings
    await inTransaction(ctx, async (ctx) => {
      const result = await importContent(ctx, from, to, importForm.parse(settings))
      await changeRow(ctx, importId, { status: 'complete', settings: { ...settings, result } })
    })
  },
  failed: (ctx, { importId }) => changeRow(ctx, importId, { status: 'failed' }),
})
