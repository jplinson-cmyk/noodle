import { type SqlBool, sql } from 'kysely'
import { courseRoles } from '../../../shared/people.ts'
import type { PersonContext } from '../../core/context.ts'
import { files } from '../../core/files.ts'
import { settings } from '../../core/settings.ts'
import { oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { currentEnrolments, isYes, managesSite, course as rights, roleIn } from '../../rights/index.ts'
import { words } from '../home/common.ts'
import { options, within } from './categories.ts'

/** The list of courses: those a person is in, those they can join, and all of them for who runs the site. */

const perPage = 12

export type Filter = { search: string; category: number | null; status: '' | 'published' | 'draft' | 'deleted'; page: number }

/** course.seeInCatalogue() for a query, for people who do not run the site. A test compares the two. */
async function seen(ctx: PersonContext) {
  const mine = await currentEnrolments(ctx).select('enrolments.course_id').where('enrolments.user_id', '=', ctx.user.id).execute()
  // Not by the role in the row: somebody can be trying out another one.
  const roles = await Promise.all(mine.map(async ({ course_id: id }) => ({ id, role: await roleIn(ctx, { id, deleted_at: null }) })))
  const as = (...wanted: string[]) => oneOf(roles.filter(({ role }) => role !== null && wanted.includes(role)).map(({ id }) => id))
  const guests = await settings.get(ctx, 'allow_guest_access')
  return sql<SqlBool>`(
    courses.id = ${as('teacher', 'assistant')}
    or (courses.is_published and (
      courses.self_enrolment
      or courses.id = ${as('student')}
      or (${guests}::boolean and (courses.starts_at is null or courses.starts_at <= ${new Date()})
        and exists (select from enrolment_methods where course_id = courses.id and type = 'guest' and enabled)))))`
}

export async function readCatalogue(ctx: PersonContext, { search, category, status, page }: Filter) {
  const manages = managesSite(ctx.user)
  let query = ctx.db
    .selectFrom('courses')
    .innerJoin('categories', 'categories.id', 'courses.category_id')
    .where('courses.deleted_at', manages && status === 'deleted' ? 'is not' : 'is', null)
  if (!manages) query = query.where(await seen(ctx))
  else if (status === 'published' || status === 'draft') query = query.where('courses.is_published', '=', status === 'published')
  if (search.trim() !== '')
    query = query.where((e) => e.or([contains<'courses' | 'categories'>('courses.title', search.trim())(e), contains<'courses' | 'categories'>('courses.code', search.trim())(e)]))
  if (category !== null) query = query.where('courses.category_id', '=', oneOf(await within(ctx, category)))

  const [rows, { total }, categories] = await Promise.all([
    query
      .selectAll('courses')
      .select('categories.name as category')
      .orderBy('courses.title')
      .orderBy('courses.id')
      .limit(perPage)
      .offset((page - 1) * perPage)
      .execute(),
    query.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow(),
    options(ctx),
  ])

  const ids = rows.map((course) => course.id)
  const [covers, teachers] = await Promise.all([
    files.of(ctx, 'course', ids, 'cover'),
    currentEnrolments(ctx)
      .innerJoin('users', 'users.id', 'enrolments.user_id')
      .select(['enrolments.course_id', 'users.name'])
      .where('enrolments.course_id', '=', oneOf(ids))
      .where('enrolments.role', '=', 'teacher')
      .orderBy('enrolments.id')
      .execute(),
  ])

  return {
    manages,
    categories,
    perPage,
    total,
    courses: await Promise.all(
      rows.map(async (course) => {
        const isDeleted = course.deleted_at !== null
        const role = await roleIn(ctx, course)
        const cover = covers.findLast((file) => file.attachable_id === course.id)
        return {
          id: course.id,
          code: course.code,
          title: course.title,
          category: course.category,
          isDeleted,
          isPublished: course.is_published,
          role: role && courseRoles[role],
          teachers: teachers.filter((teacher) => teacher.course_id === course.id).map((teacher) => teacher.name),
          summary: words(course.summary, 200),
          cover: cover && !isDeleted ? files.url(cover) : null,
          canOpen: isYes(await rights.view(ctx, course)),
          /** Only somebody who is in it reads when it opens. Others can join. */
          startsAt: role === null ? null : course.starts_at,
        }
      }),
    ),
  }
}
