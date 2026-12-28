import { countries } from '../../../shared/countries.ts'
import { courseRoles } from '../../../shared/people.ts'
import type { PersonContext } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { limitCourse } from '../../core/groups.ts'
import { adminMenu } from '../../core/menus.ts'
import { settings } from '../../core/settings.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import { allow, type CourseRow, canMark, coursesSharedWith, isYes, managesSite, activity as onActivity, course as onCourse, user as rights } from '../../rights/index.ts'
import { shownFields } from '../accounts/custom-fields.ts'
import { headingOf, listed, placeOf, readable } from '../forums/forum.ts'

export const postsPerPage = 20

/** The person, and the courses that the reader knows them from. 404 for somebody the reader may know nothing about. */
async function meet(ctx: PersonContext, personId: number) {
  const person = found(await ctx.db.selectFrom('users').selectAll().where('id', '=', personId).executeTakeFirst())
  allow(await rights.viewProfile(ctx, person))
  const shared = await coursesSharedWith(ctx, person.id)
  return { person, shared, gone: person.erased_at !== null || (person.suspended_at !== null && !managesSite(ctx.user)) }
}

const oneOfShared = (shared: CourseRow[], courseId: number | null): CourseRow | null => (courseId === null ? null : (shared.find((course) => course.id === courseId) ?? missing()))

/** One person's page. With a course it shows them as a member of that course. */
export async function profile(ctx: PersonContext, personId: number, courseId: number | null) {
  const { person, shared, gone } = await meet(ctx, personId)
  const course = oneOfShared(shared, courseId)
  if (gone) return { gone: true as const, name: person.erased_at ? 'Deleted user' : person.name }

  const self = person.id === ctx.user.id
  const siteStaff = managesSite(ctx.user)
  const staff = siteStaff || (await Promise.all(shared.map((one) => canMark(ctx, one)))).includes(true)
  const emailShown = self || staff || person.email_visibility === 'everyone' || (person.email_visibility === 'course' && shared.length > 0)
  const [titles, enrolment, fields, badges, siteZone] = await Promise.all([
    ctx.db
      .selectFrom('courses')
      .select(['id', 'title'])
      .where('id', '=', oneOf(shared.map((one) => one.id)))
      .orderBy('title')
      .execute(),
    course ? ctx.db.selectFrom('enrolments').select('role').where('course_id', '=', course.id).where('user_id', '=', person.id).where(isCurrent()).executeTakeFirst() : undefined,
    shownFields(ctx, person.id),
    badgesOf(ctx, person.id, self, course?.id ?? null),
    settings.get(ctx, 'timezone'),
  ])
  return {
    gone: false as const,
    id: person.id,
    name: person.name,
    picture: person.avatar_file_id === null ? null : files.url({ id: person.avatar_file_id }),
    description: person.description,
    self,
    /** Where the person who reads can change this profile. */
    editUrl: self ? '/settings/profile' : isYes(await rights.update(ctx, person)) ? `/admin/users/${person.id}` : null,
    email: emailShown ? person.email : null,
    country: person.country && (countries[person.country as keyof typeof countries] ?? person.country),
    city: person.city,
    timezone: self || siteStaff ? (person.timezone ?? siteZone).replaceAll('_', ' ') : null,
    phone: self || siteStaff ? person.phone : null,
    webPage: person.web_page,
    interests: (person.interests as string[] | null) ?? [],
    fields,
    courses: titles,
    course: course && {
      id: course.id,
      title: titles.find((one) => one.id === course.id)?.title ?? '',
      role: enrolment ? courseRoles[enrolment.role as keyof typeof courseRoles] : null,
    },
    badges,
    reports: await reportsAbout(ctx, person.id, self, course, enrolment?.role === 'student'),
    /** Null: only for the person and for staff. */
    visits: self || staff ? { first: person.first_login_at, last: person.last_access_at } : null,
  }
}

async function reportsAbout(ctx: PersonContext, personId: number, self: boolean, course: CourseRow | null, learns: boolean) {
  if (self) {
    return [
      { label: 'Browser sessions', url: '/user/sessions' },
      { label: 'Grades overview', url: '/grades' },
    ]
  }
  if (!course) return []
  const reached = async () =>
    (await ctx.db
      .selectFrom('users')
      .select('id')
      .where('id', '=', personId)
      .where(await limitCourse(ctx, course, 'users.id'))
      .executeTakeFirst()) !== undefined
  const [grades, logs] = await Promise.all([learns && isYes(await onCourse.viewGradebook(ctx, course)) && (await reached()), onCourse.viewLogs(ctx, course)])
  return [
    ...(grades ? [{ label: 'Grades', url: `/courses/${course.id}/grades/user?student=${personId}` }] : []),
    ...(isYes(logs) ? [{ label: 'Logs', url: `/courses/${course.id}/reports/logs?person=${personId}` }] : []),
  ]
}

/** All of your own; of others those that they show. */
async function badgesOf(ctx: PersonContext, personId: number, self: boolean, courseId: number | null) {
  const rows = await ctx.db
    .selectFrom('badge_awards')
    .innerJoin('badges', 'badges.id', 'badge_awards.badge_id')
    .select(['badges.id', 'badges.name', 'badge_awards.hash'])
    .where('badge_awards.user_id', '=', personId)
    .$if(!self, (query) => query.where('badge_awards.is_public', '=', true))
    .$if(courseId !== null, (query) => query.where('badges.course_id', '=', courseId))
    .orderBy('badge_awards.awarded_at', 'desc')
    .orderBy('badge_awards.id', 'desc')
    .limit(20)
    .execute()
  const images = await files.of(
    ctx,
    'badge',
    rows.map((row) => row.id),
    'badge',
  )
  return rows.map(({ id, name, hash }) => {
    const image = images.find((file) => file.attachable_id === id)
    return { hash, name, image: image ? files.url(image) : null }
  })
}

/** What one person wrote in the forums, newest first: only what the reader could read in the forum itself. */
export async function postsOf(ctx: PersonContext, personId: number, { courseId, starts, page }: { courseId: number | null; starts: boolean; page: number }) {
  const { person, shared, gone } = await meet(ctx, personId)
  if (gone) missing()
  const course = oneOfShared(shared, courseId)
  const about = { name: person.name, perPage: postsPerPage }

  const forums = await ctx.db
    .selectFrom('activities')
    .selectAll('activities')
    .where('activities.course_id', '=', oneOf((course ? [course] : shared).map((one) => one.id)))
    .where('activities.deleted_at', 'is', null)
    .where((e) => e.exists(e.selectFrom('forums').select('forums.activity_id').whereRef('forums.activity_id', '=', 'activities.id')))
    .where((e) =>
      e.exists(
        e
          .selectFrom('posts')
          .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
          .select('posts.id')
          .whereRef('discussions.activity_id', '=', 'activities.id')
          .where('posts.user_id', '=', person.id),
      ),
    )
    .execute()
  const open = await Promise.all(forums.map(async (forum) => isYes(await onActivity.view(ctx, forum))))
  const places = await Promise.all(forums.filter((_, i) => open[i]).map((forum) => placeOf(ctx, forum)))
  if (places.length === 0) return { ...about, total: 0, posts: [] }
  const inForums = await Promise.all(places.map(async (place) => ({ listed: await listed(ctx, place), readable: await readable(ctx, place) })))

  const query = ctx.db
    .selectFrom('posts')
    .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
    .innerJoin('activities', 'activities.id', 'discussions.activity_id')
    .innerJoin('courses', 'courses.id', 'activities.course_id')
    .where('posts.user_id', '=', person.id)
    .where('posts.deleted_at', 'is', null)
    .where((e) => e.or(inForums.map((forum) => e.and([forum.listed, forum.readable]))))
    .$if(starts, (all) => all.where('posts.parent_id', 'is', null))
  const [{ total }, rows] = await Promise.all([
    query.select((e) => e.fn.countAll<number>().as('total')).executeTakeFirstOrThrow(),
    query
      .select([
        'posts.id',
        'posts.discussion_id',
        'posts.subject',
        'posts.parent_id',
        'posts.body',
        'posts.created_at',
        'discussions.title',
        'activities.title as activity',
        'courses.title as course',
      ])
      .orderBy('posts.created_at', 'desc')
      .orderBy('posts.id', 'desc')
      .limit(postsPerPage)
      .offset((page - 1) * postsPerPage)
      .execute(),
  ])
  return {
    ...about,
    total: Number(total),
    posts: rows.map(({ subject, parent_id, title, ...post }) => ({ ...post, heading: headingOf({ subject, parent_id }, title) })),
  }
}

/** The page "Reports" of a person: every report that is open to them. */
export async function reports(ctx: PersonContext) {
  const courses = await coursesSharedWith(ctx, ctx.user.id)
  const open = await Promise.all(courses.map(async (course) => isYes(await onCourse.viewReports(ctx, course))))
  const titles = await ctx.db
    .selectFrom('courses')
    .select(['id', 'title'])
    .where('id', '=', oneOf(courses.filter((_, i) => open[i]).map((course) => course.id)))
    .orderBy('title')
    .execute()
  return {
    courses: titles,
    site: (await adminMenu(ctx)).filter((item) => item.tab === 'Reports').map(({ label, url }) => ({ label, url })),
  }
}
