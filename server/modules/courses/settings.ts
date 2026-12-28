import type { CourseForm, FormatOptions } from '../../../shared/courses.ts'
import { uploadSizes } from '../../../shared/courses.ts'
import { config } from '../../config.ts'
import type { Course } from '../../core/activities.ts'
import { audit } from '../../core/audit.ts'
import { type Context, inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { beginOutline } from '../../core/outline.ts'
import { decrypt } from '../../core/secret.ts'
import { settings } from '../../core/settings.ts'
import { time } from '../../core/time.ts'
import { isYes, managesSite, course as rights } from '../../rights/index.ts'
import { addAnnouncements } from '../forums/type.ts'
import { options } from './categories.ts'
import { type CourseValues, changeCourse, createCourse } from './courses.ts'

/** The form of a course, new or not. Callers ask for the right first. */

const day = 86_400_000
const formatOf = (course: Course): FormatOptions => (course.format_options as FormatOptions | null) ?? {}

/** What an administrator chose for new courses. */
async function fresh(ctx: PersonContext, categoryId: number | null, categories: { value: number }[]): Promise<CourseForm> {
  const today = `${(await time.forInput(ctx, new Date())).slice(0, 10)}T00:00`
  const days = await settings.get(ctx, 'course_default_end_after_days')
  // An address or a setting can name a category that is gone.
  const known = [categoryId, await settings.get(ctx, 'course_default_category')].find((id) => categories.some((category) => category.value === id)) ?? null
  return {
    title: '',
    code: '',
    category_id: known,
    is_published: await settings.get(ctx, 'course_default_published'),
    starts_at: today,
    ends_at: days ? await time.forInput(ctx, new Date((await time.toUtc(ctx, today)).getTime() + days * day)) : null,
    id_number: null,
    summary: null,
    cover: null,
    format: 'sections',
    layout: 'all',
    activity_id: null,
    sections: 4,
    show_grades: await settings.get(ctx, 'course_default_show_grades'),
    show_dates: true,
    show_completion_conditions: true,
    max_upload_mb: null,
    completion_enabled: await settings.get(ctx, 'course_default_completion'),
    group_mode: 'none',
    group_mode_forced: false,
    default_grouping_id: null,
  }
}

export async function newCourseForm(ctx: PersonContext, categoryId: number | null) {
  const siteMb = await settings.get(ctx, 'max_upload_mb')
  const categories = await options(ctx)
  return { categories, siteMb, values: await fresh(ctx, categoryId, categories) }
}

export async function readForm(ctx: PersonContext, course: Course) {
  const siteMb = await settings.get(ctx, 'max_upload_mb')
  const [categories, own, activities, groupings, covers] = await Promise.all([
    options(ctx),
    ctx.db.selectFrom('categories').select('name').where('id', '=', course.category_id).executeTakeFirst(),
    candidates(ctx, course.id).execute(),
    ctx.db.selectFrom('groupings').select(['id as value', 'name as label']).where('course_id', '=', course.id).orderBy('name').execute(),
    files.of(ctx, 'course', course.id, 'cover'),
  ])
  const { layout = 'all', activity_id = null } = formatOf(course)
  const values: CourseForm = {
    title: course.title,
    code: course.code,
    category_id: course.category_id,
    is_published: course.is_published,
    starts_at: (await time.forInput(ctx, course.starts_at)) || null,
    ends_at: (await time.forInput(ctx, course.ends_at)) || null,
    id_number: course.id_number,
    summary: course.summary,
    cover: null,
    format: course.format as CourseForm['format'],
    layout,
    activity_id: activities.some((activity) => activity.value === activity_id) ? activity_id : null,
    sections: 0,
    show_grades: course.show_grades,
    show_dates: course.show_dates,
    show_completion_conditions: course.show_completion_conditions,
    // The limit of the site can be lower than it was.
    max_upload_mb: uploadSizes(siteMb).includes(course.max_upload_mb ?? 0) ? course.max_upload_mb : null,
    completion_enabled: course.completion_enabled,
    group_mode: course.group_mode as CourseForm['group_mode'],
    group_mode_forced: course.group_mode_forced,
    default_grouping_id: course.default_grouping_id,
  }
  const [cover] = covers.slice(-1)
  return {
    title: course.title,
    code: course.code,
    categories,
    siteMb,
    values,
    /** Null for who may not move the course: its place as they read it. */
    place: managesSite(ctx.user) ? null : (categories.find((one) => one.value === course.category_id)?.label ?? own?.name ?? ''),
    activities,
    groupings,
    cover: cover ? files.url(cover) : null,
    joining: course.self_enrolment ? { key: course.enrolment_key && decrypt(course.enrolment_key), page: new URL(`/courses/${course.id}/join`, config.url).href } : null,
    canDelete: isYes(await rights.delete(ctx, course)),
  }
}

/** What a single activity course can open. */
const candidates = (ctx: Context, courseId: number) =>
  ctx.db
    .selectFrom('activities')
    .select(['id as value', 'title as label'])
    .where('course_id', '=', courseId)
    .where('type', '!=', 'subsection')
    .where('deleted_at', 'is', null)
    .orderBy('position')
    .orderBy('id')

/** The columns that the form fills, checked against the site and against this course, or null for a new one. */
async function columns(ctx: PersonContext, form: CourseForm, course: Course | null): Promise<CourseValues> {
  const { layout, activity_id, sections: _, cover: __, category_id, ...plain } = form
  const errors: Record<string, string> = {}
  const mayPlace = managesSite(ctx.user)
  if (mayPlace && !(category_id && (await ctx.db.selectFrom('categories').select('id').where('id', '=', category_id).executeTakeFirst()))) {
    errors.category_id = 'Choose a category.'
  }
  if (form.max_upload_mb !== null && !uploadSizes(await settings.get(ctx, 'max_upload_mb')).includes(form.max_upload_mb)) {
    errors.max_upload_mb = 'Choose a size from the list.'
  }
  const activities = course ? await candidates(ctx, course.id).execute() : []
  if (activity_id === null ? form.format === 'single' && activities.length > 0 : !activities.some((activity) => activity.value === activity_id)) {
    errors.activity_id = 'Choose the activity this course opens.'
  }
  if (form.default_grouping_id !== null) {
    const grouping = await ctx.db
      .selectFrom('groupings')
      .select('id')
      .where('id', '=', form.default_grouping_id)
      .where('course_id', '=', course?.id ?? 0)
      .executeTakeFirst()
    if (!grouping) errors.default_grouping_id = 'Choose a grouping from the list.'
  }
  if (Object.keys(errors).length > 0) fieldErrors(errors)

  return {
    ...plain,
    ...(mayPlace && category_id !== null && { category_id }),
    starts_at: await time.toUtc(ctx, form.starts_at, 'starts_at'),
    ends_at: await time.toUtc(ctx, form.ends_at, 'ends_at'),
    format_options: { layout, activity_id } satisfies FormatOptions,
  }
}

/** With its first sections, and a place for announcements. */
export async function addCourse(ctx: PersonContext, form: CourseForm): Promise<Course> {
  const values = (await columns(ctx, form, null)) as Parameters<typeof createCourse>[1]
  return inTransaction(ctx, async (ctx) => {
    const course = await createCourse(ctx, values)
    await beginOutline(ctx, course.id, form.sections)
    if (course.format !== 'single') {
      const general = await ctx.db.selectFrom('sections').selectAll().where('course_id', '=', course.id).where('position', '=', 0).executeTakeFirstOrThrow()
      await addAnnouncements(ctx, course, general)
    }
    await audit(ctx, 'course.created', { subject: ['course', course.id], courseId: course.id, data: { title: course.title, code: course.code } })
    return course
  })
}

export async function saveForm(ctx: PersonContext, course: Course, form: CourseForm): Promise<void> {
  const values = await columns(ctx, form, course)
  await inTransaction(ctx, async (ctx) => {
    await changeCourse(ctx, course.id, values)
    if (form.cover === null) return
    const old = await files.of(ctx, 'course', course.id, 'cover')
    await files.store(ctx, { to: ['course', course.id], collection: 'cover', upload: form.cover, only: ['jpg', 'jpeg', 'png', 'webp'], field: 'cover' })
    await files.remove(ctx, ...old)
  })
}

export const removeCover = async (ctx: PersonContext, course: Course): Promise<void> => files.remove(ctx, ...(await files.of(ctx, 'course', course.id, 'cover')))
