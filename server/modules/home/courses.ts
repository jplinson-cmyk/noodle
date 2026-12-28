import type { CourseChoices } from '../../../shared/home.ts'
import { courseChoices } from '../../../shared/home.ts'
import { progress } from '../../core/completion.ts'
import type { PersonContext } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { preferences } from '../../core/preferences.ts'
import { oneOf } from '../../core/standing.ts'
import { enrolmentsOf } from '../../rights/facts.ts'
import { hasEnded, hasStarted } from '../../rights/index.ts'
import { words } from './common.ts'

const byTitle = new Intl.Collator('en', { sensitivity: 'base' })

/** The courses somebody is in now, by title. Students do not hear about a course until it is published. */
export async function myCourses(ctx: PersonContext) {
  const roles = new Map((await enrolmentsOf(ctx, ctx.user.id)).map((enrolment) => [enrolment.course_id, enrolment.role]))
  const rows = await ctx.db
    .selectFrom('courses')
    .leftJoin('categories', 'categories.id', 'courses.category_id')
    .select(['courses.id', 'courses.title', 'courses.code', 'courses.summary', 'courses.is_published', 'courses.starts_at', 'courses.ends_at', 'categories.name as category'])
    .where('courses.id', '=', oneOf([...roles.keys()]))
    .where('courses.deleted_at', 'is', null)
    .execute()
  return rows
    .map((row) => ({ ...row, role: roles.get(row.id) ?? '' }))
    .filter((course) => course.role !== 'student' || course.is_published)
    .sort((a, b) => byTitle.compare(a.title, b.title) || a.id - b.id)
}
type MyCourse = Awaited<ReturnType<typeof myCourses>>[number]
type Flags = { starred: boolean; hidden: boolean; last_accessed_at: Date | null }

const standard: CourseChoices = { filter: 'all', sort: 'accessed', layout: 'card', size: '12' }

async function choicesOf(ctx: PersonContext): Promise<CourseChoices> {
  const stored = await Promise.all(Object.entries(standard).map(async ([name, otherwise]) => [name, await preferences.get(ctx, ctx.user.id, `courses.${name}`, otherwise)]))
  return courseChoices.catch(standard).parse(Object.fromEntries(stored))
}

export async function chooseCourses(ctx: PersonContext, chosen: Partial<CourseChoices>): Promise<void> {
  for (const [name, value] of Object.entries(chosen)) await preferences.set(ctx, ctx.user.id, `courses.${name}`, value)
}

const isListed: Record<CourseChoices['filter'], (course: MyCourse, flags?: Flags) => boolean> = {
  all: () => true,
  inprogress: (course) => hasStarted(course) && !hasEnded(course),
  future: (course) => !hasStarted(course),
  past: hasEnded,
  starred: (_, flags) => flags?.starred ?? false,
  hidden: () => true,
}

/** The courses of this person, as a block of the Dashboard and as the page My courses. */
export async function courseOverview(ctx: PersonContext, search: string, asked: number) {
  const [all, chosen, rows] = await Promise.all([
    myCourses(ctx),
    choicesOf(ctx),
    ctx.db.selectFrom('course_user_flags').select(['course_id', 'starred', 'hidden', 'last_accessed_at']).where('user_id', '=', ctx.user.id).execute(),
  ])
  const flags = new Map(rows.map((row) => [row.course_id, row]))
  const lastSeen = (course: MyCourse) => flags.get(course.id)?.last_accessed_at?.getTime() ?? 0
  const wanted = search.trim().toLowerCase()

  const listed = all.filter((course) => {
    const own = flags.get(course.id)
    return (own?.hidden ?? false) === (chosen.filter === 'hidden') && isListed[chosen.filter](course, own) && `${course.title} ${course.code}`.toLowerCase().includes(wanted)
  })
  // They come by title, and sorting keeps that order among equals.
  if (chosen.sort === 'accessed') listed.sort((a, b) => lastSeen(b) - lastSeen(a))

  const perPage = chosen.size === 'all' ? Math.max(1, listed.length) : Number(chosen.size)
  const page = Math.min(Math.max(1, asked), Math.max(1, Math.ceil(listed.length / perPage)))
  const shown = listed.slice((page - 1) * perPage, page * perPage)
  const ids = shown.map((course) => course.id)
  const learnt = shown.filter((course) => course.role === 'student').map((course) => course.id)
  const [covers, done] = await Promise.all([files.of(ctx, 'course', ids, 'cover'), progress(ctx, learnt, ctx.user.id)])

  return {
    none: all.length === 0,
    chosen,
    total: listed.length,
    page,
    perPage,
    courses: shown.map((course) => {
      const cover = covers.find((file) => file.attachable_id === course.id)
      const { completed = 0, tracked = 0 } = done.get(course.id) ?? {}
      return {
        id: course.id,
        title: course.title,
        category: course.category,
        cover: cover ? files.url(cover) : null,
        isPublished: course.is_published,
        startsAt: hasStarted(course) ? null : course.starts_at,
        summary: chosen.layout === 'summary' ? words(course.summary, 400) : '',
        starred: flags.get(course.id)?.starred ?? false,
        hidden: flags.get(course.id)?.hidden ?? false,
        /** 0 to 100, or null when nothing is counted. */
        percent: tracked > 0 ? Math.round((100 * completed) / tracked) : null,
      }
    }),
  }
}

export async function flagCourse(ctx: PersonContext, courseId: number, flag: Partial<Pick<Flags, 'starred' | 'hidden'>>): Promise<void> {
  const course = found((await myCourses(ctx)).find((one) => one.id === courseId))
  await ctx.db
    .insertInto('course_user_flags')
    .values({ user_id: ctx.user.id, course_id: course.id, ...flag })
    .onConflict((row) => row.columns(['user_id', 'course_id']).doUpdateSet({ ...flag, updated_at: new Date() }))
    .execute()
}
