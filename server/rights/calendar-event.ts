import type { Context } from '../core/context.ts'
import { type Answer, yesIf } from './answer.ts'
import { refusal } from './course.ts'
import { type CourseRow, findCourse, type GroupRow, isInGroup, me, type Row } from './facts.ts'
import { canMark, managesSite, ownGroupsOnly } from './roles.ts'

type Group = Pick<GroupRow, 'id' | 'course_id'>

/** Anyone keeps their own events. Course staff add events for the course and the groups they see, site staff add site events. */
export async function create(ctx: Context, type: string, course?: CourseRow | null, group?: Group | null): Promise<Answer> {
  if (type === 'user') return yesIf(ctx.user !== null)
  if (type === 'site') return yesIf(managesSite(ctx.user))
  if (type !== 'course' && type !== 'group') return 'no'
  if (!course) return 'missing'
  const marks = await canMark(ctx, course)
  const reaches = type === 'course' || (group?.course_id === course.id && (!(await ownGroupsOnly(ctx, course)) || (await isInGroup(ctx, me(ctx), group.id))))
  return marks && reaches ? 'yes' : refusal(ctx, course)
}

/** Imported events change only through their subscription. */
export async function update(ctx: Context, event: Row<'calendar_events', 'type' | 'user_id' | 'course_id' | 'group_id' | 'subscription_id'>): Promise<Answer> {
  if (event.type === 'user' && event.user_id !== me(ctx)) return 'missing'
  if (event.subscription_id !== null) return { no: 'This event comes from an imported calendar.' }
  const course = event.course_id === null ? null : await findCourse(ctx, event.course_id)
  const group = event.group_id === null ? null : await ctx.db.selectFrom('groups').select(['id', 'course_id']).where('id', '=', event.group_id).executeTakeFirst()
  return create(ctx, event.type, course, group)
}
export { update as delete }
