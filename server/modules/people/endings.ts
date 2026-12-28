import { sql } from 'kysely'
import type { Context } from '../../core/context.ts'
import { inTransaction } from '../../core/context.ts'
import { type NoticeType, notify } from '../../core/notify.ts'
import { isCurrent, oneOf } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { guests, joining } from '../../rights/index.ts'

/** Somebody who joined with a key loses the course soon. */
export const endingNotice: NoticeType = {
  key: 'enrolment.ending',
  group: 'Course',
  label: 'Your time in a course ending soon',
  /** Not when a teacher ended it meanwhile, or lets the person stay. */
  still: async (ctx, userIds, { enrolmentId }) => {
    const row = await ctx.db.selectFrom('enrolments').select('id').where('id', '=', Number(enrolmentId)).where('ends_at', 'is not', null).where(isCurrent()).executeTakeFirst()
    return row ? userIds : []
  },
}

/** Tells teachers, and the person if the teacher wants it, that an enrolment made with a key runs out soon. Everyone once. */
export async function warnAboutEndings(ctx: Context): Promise<void> {
  const methods = await ctx.db
    .selectFrom('enrolment_methods')
    .innerJoin('courses', 'courses.id', 'enrolment_methods.course_id')
    .select(['courses.id', 'courses.title', 'enrolment_methods.settings'])
    .where('enrolment_methods.type', '=', 'self')
    .where('enrolment_methods.enabled', '=', true)
    .where('courses.deleted_at', 'is', null)
    .execute()
  const courses = methods.map((row) => ({ ...row, ...joining.selfDefaults, ...guests.methodSettings(row) })).filter((course) => course.notify !== 'no')
  if (courses.length === 0) return

  await inTransaction(ctx, async (ctx) => {
    const until = courses.map((course) => new Date(Date.now() + course.notify_days * 86_400_000))
    // Marked while they are found, so two runs at once warn only once.
    const { rows: endings } = await sql<{ id: number; course_id: number; user_id: number; name: string; ends_at: Date }>`
      update enrolments set expiry_warned_at = ${new Date()}
      from unnest(${courses.map((course) => course.id)}::bigint[], ${until}::timestamp[]) as soon (course_id, until), users
      where enrolments.course_id = soon.course_id and enrolments.ends_at <= soon.until and enrolments.method = 'self'
        and enrolments.expiry_warned_at is null and ${isCurrent()} and users.id = enrolments.user_id
      returning enrolments.id, enrolments.course_id, enrolments.user_id, users.name, enrolments.ends_at`.execute(ctx.db)
    if (endings.length === 0) return

    const people = await ctx.db
      .selectFrom('enrolments')
      .innerJoin('users', 'users.id', 'enrolments.user_id')
      .select(['users.id', 'users.timezone', 'enrolments.course_id', 'enrolments.role'])
      .where('enrolments.course_id', '=', oneOf(endings.map((ending) => ending.course_id)))
      .where((e) => e.or([e('enrolments.role', '=', 'teacher'), e('enrolments.id', '=', oneOf(endings.map((ending) => ending.id)))]))
      .where(isCurrent())
      .execute()

    for (const ending of endings) {
      const course = courses.find((one) => one.id === ending.course_id)
      if (!course) continue
      const told = people.filter((one) => one.course_id === course.id && (one.id === ending.user_id ? course.notify === 'both' : one.role === 'teacher'))
      for (const person of told) {
        const date = await time.show(ctx, ending.ends_at, person)
        const own = person.id === ending.user_id
        const title = own ? `Your access ends on ${date}` : `Access for ${ending.name} ends on ${date}`
        await notify(ctx, person.id, {
          type: endingNotice.key,
          title,
          body: course.title,
          url: own ? `/courses/${course.id}` : `/courses/${course.id}/participants`,
          courseId: course.id,
          aboutId: ending.user_id,
          data: { enrolmentId: ending.id },
          mail: { subject: title, lines: [title, `Course: ${course.title}`], button: 'Open the course' },
        })
      }
    }
  })
}
