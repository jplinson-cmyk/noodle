import { type Expression, type SqlBool, sql } from 'kysely'
import type { Course } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import { gradesFor, itemFor, record, studentsWhere } from '../../core/gradebook.ts'
import { menu as groupMenu, limit, limitCourse } from '../../core/groups.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import { contains } from '../../core/text.ts'
import { allow, grade as gradeRights } from '../../rights/index.ts'
import { personOf } from './board.ts'
import { headingOf, me, modeOf, type Place, readGradeType } from './forum.ts'

/** Lists of people that only staff open: one mark for the whole forum, and who is told about new posts. */

const courseOf = async (ctx: Context, place: Place): Promise<Course> =>
  found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', place.activity.course_id).executeTakeFirst())

/** 404 when the forum has no mark that somebody types. */
async function openGrading(ctx: Context, place: Place) {
  if ((await readGradeType(ctx, place.forum)) === 'none') missing()
  const item = await itemFor(ctx, place.activity)
  allow(await gradeRights.update(ctx, item, 0))
  return item
}

const gradedPerPage = 25

export async function readGrading(ctx: Context, place: Place, { page, group }: { page: number; group?: number | null }) {
  const item = await openGrading(ctx, place)
  const menu = await groupMenu(ctx, place.activity)
  const chosen = menu?.groups.some((one) => one.id === group) ? (group as number) : null
  const course = await courseOf(ctx, place)
  const all = ctx.db
    .selectFrom('users')
    .where(await studentsWhere(ctx, course, 'users.id'))
    .where(await limit(ctx, place.activity, 'users.id', chosen))
  const { total } = await all.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow()
  const students = await all
    .select(['id', 'name', 'avatar_file_id'])
    .orderBy('name')
    .orderBy('id')
    .limit(gradedPerPage)
    .offset((page - 1) * gradedPerPage)
    .execute()
  const ids = students.map((student) => student.id)
  const [grades, posts] = await Promise.all([
    gradesFor(ctx, [item], ids),
    ctx.db
      .selectFrom('posts')
      .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
      .select(['posts.id', 'posts.user_id', 'posts.discussion_id', 'posts.parent_id', 'posts.subject', 'posts.body', 'posts.created_at', 'discussions.title'])
      .where('discussions.activity_id', '=', place.activity.id)
      .where('discussions.deleted_at', 'is', null)
      .where('posts.deleted_at', 'is', null)
      .where('posts.user_id', '=', oneOf(ids))
      .orderBy('posts.id')
      .execute(),
  ])
  const written = Map.groupBy(posts, (post) => post.user_id)

  return {
    menu,
    group: chosen,
    total,
    perPage: gradedPerPage,
    /** The words of the scale, or else the maximum. */
    words: item.type === 'scale' ? item.words : null,
    max: item.max_points,
    students: students.map((student) => {
      const grade = grades.get(student.id)?.[item.id]
      return {
        id: student.id,
        ...personOf(student.name, student.avatar_file_id),
        points: grade?.points ?? null,
        feedback: grade?.feedback ?? '',
        posts: (written.get(student.id) ?? []).map((post) => ({
          id: post.id,
          discussion_id: post.discussion_id,
          heading: headingOf(post, post.title),
          created_at: post.created_at,
          body: post.body,
        })),
      }
    }),
  }
}

export async function gradeStudent(ctx: Context, place: Place, studentId: number, points: number | null, feedback: string): Promise<{ name: string }> {
  const item = await openGrading(ctx, place)
  const student = await ctx.db
    .selectFrom('users')
    .select(['id', 'name'])
    .where('id', '=', studentId)
    .where(await studentsWhere(ctx, await courseOf(ctx, place), 'users.id'))
    .where(await limit(ctx, place.activity, 'users.id'))
    .executeTakeFirst()
  const { name } = found(student)
  allow(await gradeRights.update(ctx, item, studentId))
  await record(ctx, item, studentId, points, { feedback, markerId: me(ctx) })
  return { name }
}

const subscribersPerPage = 50

/** For .where() on 'users': whom the reader may see, in the course and in this forum. */
async function peopleHere(ctx: Context, place: Place): Promise<Expression<SqlBool>> {
  const course = await courseOf(ctx, place)
  return sql<SqlBool>`(users.suspended_at is null and users.erased_at is null
    and exists (select from enrolments where enrolments.user_id = users.id and enrolments.course_id = ${course.id} and ${isCurrent()})
    and ${await limitCourse(ctx, course, 'users.id')} and ${await limit(ctx, place.activity, 'users.id')})`
}

export async function readSubscribers(ctx: Context, place: Place, { search, page }: { search: string; page: number }) {
  const mode = modeOf(place.forum)
  let all = ctx.db.selectFrom('users').where(await peopleHere(ctx, place))
  if (search !== '') all = all.where(contains<'users'>('users.name', search))
  const { total } = await all.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow()
  const people = await all
    .leftJoin('forum_subscriptions as own', (join) => join.onRef('own.user_id', '=', 'users.id').on('own.activity_id', '=', place.activity.id))
    .select(['users.id', 'users.name', 'users.avatar_file_id', 'own.is_subscribed'])
    .orderBy('users.name')
    .orderBy('users.id')
    .limit(subscribersPerPage)
    .offset((page - 1) * subscribersPerPage)
    .execute()
  return {
    mode,
    total,
    perPage: subscribersPerPage,
    people: people.map((person) => ({
      id: person.id,
      ...personOf(person.name, person.avatar_file_id),
      subscribed: mode === 'forced' || (mode !== 'disabled' && (person.is_subscribed ?? mode === 'auto')),
    })),
  }
}

/** 404 for somebody who is not in the list. */
export async function findSubscriber(ctx: Context, place: Place, userId: number): Promise<{ id: number }> {
  return found(
    await ctx.db
      .selectFrom('users')
      .select('id')
      .where('id', '=', userId)
      .where(await peopleHere(ctx, place))
      .executeTakeFirst(),
  )
}
