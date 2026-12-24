import type { Context } from '../core/context.ts'
import * as course from './course.ts'
import { type CourseRow, enrolmentsOf, findCourse, groupsOf, me } from './facts.ts'
import { managesSite, ownGroupsOnly } from './roles.ts'

/**
 * Courses both people are in now, that the reader may open and where they may know about the other: course staff, and
 * the students in their participants list. For site staff: every course the other person is in.
 */
export async function coursesSharedWith(ctx: Context, personId: number): Promise<CourseRow[]> {
  const mine = new Set((await enrolmentsOf(ctx, me(ctx))).map((enrolment) => enrolment.course_id))
  const theirs = (await enrolmentsOf(ctx, personId)).filter((enrolment) => managesSite(ctx.user) || mine.has(enrolment.course_id))
  const shared = await Promise.all(
    theirs.map(async (enrolment) => {
      const found = await findCourse(ctx, enrolment.course_id)
      if (!found || (await course.view(ctx, found)) !== 'yes') return undefined
      if (personId === me(ctx) || enrolment.role !== 'student') return found
      const known = (await course.seeParticipants(ctx, found)) === 'yes' && (!(await ownGroupsOnly(ctx, found)) || (await shareGroup(ctx, personId, found.id)))
      return known ? found : undefined
    }),
  )
  return shared.filter((found) => found !== undefined)
}

async function shareGroup(ctx: Context, personId: number, courseId: number): Promise<boolean> {
  const [mine, theirs] = await Promise.all([groupsOf(ctx, me(ctx)), groupsOf(ctx, personId)])
  return mine.some((group) => group.course_id === courseId && theirs.some((other) => other.id === group.id))
}
