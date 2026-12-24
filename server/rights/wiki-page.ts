import { type Context, once } from '../core/context.ts'
import { choices, groupMode, limit, mine, visibleGroups } from '../core/groups.ts'
import { marksIn, triesRoleIn, within } from './activity.ts'
import { type Answer, knownIf } from './answer.ts'
import { type ActivityRow, currentEnrolments, findActivity, findCourse, finder, me, type Row } from './facts.ts'

type PageRow = Row<'wiki_pages', 'activity_id' | 'space' | 'deleted_at'>

const everyone = 'All participants'

const findWiki = finder('wiki', (ctx, ids) => ctx.db.selectFrom('wikis').select(['activity_id as id', 'mode']).where('activity_id', 'in', ids).execute())

/**
 * One activity can hold many wikis. A space names one of them: "all" for the whole class, "g12" for a group or "u34" for
 * one student. These are the spaces the reader may read with their names, the first one being where they start.
 */
export const readableSpaces = (ctx: Context, activity: ActivityRow): Promise<Map<string, string>> =>
  once(ctx, `wiki spaces ${activity.id}`, async () => {
    const [wiki, course] = await Promise.all([findWiki(ctx, activity.id), findCourse(ctx, activity.course_id)])
    if (!wiki || !course) return new Map()
    if (wiki.mode === 'individual') return individualSpaces(ctx, activity)
    if (groupMode(activity, course) === 'none') return new Map([['all', everyone]])
    const [own, offered, visible] = await Promise.all([mine(ctx, activity, me(ctx)), choices(ctx, activity), visibleGroups(ctx, activity)])
    const spaces = new Map([...own, ...offered].map((group) => [`g${group.id}`, group.name]))
    return visible === null ? spaces.set('all', everyone) : spaces
  })

async function individualSpaces(ctx: Context, activity: ActivityRow): Promise<Map<string, string>> {
  if (!(await marksIn(ctx, activity.id))) return new Map([[`u${me(ctx)}`, ctx.user?.name ?? '']])
  // People who left the course keep their place here when they wrote something.
  const students = currentEnrolments(ctx).select('user_id').where('course_id', '=', activity.course_id).where('role', '=', 'student')
  const writers = ctx.db.selectFrom('wiki_pages').select('user_id').where('activity_id', '=', activity.id).where('user_id', 'is not', null).$narrowType<{ user_id: number }>()
  const people = await ctx.db
    .selectFrom('users')
    .select(['users.id', 'users.name'])
    .where((e) => e.or([e('users.id', 'in', students), e('users.id', 'in', writers)]))
    .where(await limit(ctx, activity, 'users.id'))
    .where('users.id', '!=', me(ctx))
    .orderBy('users.name')
    .orderBy('users.id')
    .execute()
  return new Map(people.map((person) => [`u${person.id}`, person.name]))
}

/** Staff write in every wiki they can read. Students write in their own, while the activity is open. */
export async function isWritable(ctx: Context, activity: ActivityRow, space: string): Promise<boolean> {
  if (!(await readableSpaces(ctx, activity)).has(space)) return false
  if (await marksIn(ctx, activity.id)) return true
  const [wiki, course] = await Promise.all([findWiki(ctx, activity.id), findCourse(ctx, activity.course_id)])
  if (!wiki || !course) return false
  const own =
    wiki.mode === 'individual'
      ? space === `u${me(ctx)}`
      : groupMode(activity, course) === 'none'
        ? space === 'all'
        : (await mine(ctx, activity, me(ctx))).some((group) => space === `g${group.id}`)
  // A teacher trying out the student role only looks.
  return own && !(await triesRoleIn(ctx, activity.id)) && (await within.participate(ctx, activity.id)) === 'yes'
}

/** Someone else's wiki does not exist for a person who may not read it. */
export async function view(ctx: Context, page: PageRow): Promise<Answer> {
  const activity = await findActivity(ctx, page.activity_id)
  if (!activity) return 'missing'
  const seen = await within.view(ctx, activity.id)
  if (seen !== 'yes') return seen
  return knownIf((await readableSpaces(ctx, activity)).has(page.space) && (page.deleted_at === null || (await marksIn(ctx, activity.id))))
}

export async function create(ctx: Context, activity: ActivityRow, space: string): Promise<Answer> {
  const seen = await within.view(ctx, activity.id)
  if (seen !== 'yes') return seen
  if (await isWritable(ctx, activity, space)) return 'yes'
  return (await readableSpaces(ctx, activity)).has(space) ? 'no' : 'missing'
}

/** New versions, comments and files. */
export async function update(ctx: Context, page: PageRow): Promise<Answer> {
  const seen = page.deleted_at === null ? await view(ctx, page) : 'missing'
  const activity = await findActivity(ctx, page.activity_id)
  return seen !== 'yes' || (activity && (await isWritable(ctx, activity, page.space))) ? seen : 'no'
}

/** Remove and bring back pages, delete a version, take over from someone who is writing. */
export async function moderate(ctx: Context, page: PageRow): Promise<Answer> {
  const seen = await view(ctx, page)
  return seen !== 'yes' || (await marksIn(ctx, page.activity_id)) ? seen : 'no'
}

export const deleteComment = (ctx: Context, page: PageRow, by: Row<'wiki_comments', 'user_id'>): Promise<Answer> =>
  by.user_id === me(ctx) ? update(ctx, page) : moderate(ctx, page)
