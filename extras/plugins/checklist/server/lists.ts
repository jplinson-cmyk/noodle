import type { Activity, Course } from '../../../../server/core/activities.ts'
import type { Context, PersonContext } from '../../../../server/core/context.ts'
import { found } from '../../../../server/core/errors.ts'
import { studentsWhere } from '../../../../server/core/gradebook.ts'
import { menu as groupMenu, limit } from '../../../../server/core/groups.ts'
import { oneOf } from '../../../../server/core/standing.ts'
import { isYes, learnsIn, onlyAllowed, activity as rights } from '../../../../server/rights/index.ts'
import { type By, counts, itemsOf, outOfLine, progress, takes, ticksOf, whoTicksIn } from './checklists.ts'

/** What the pages show. */

export const courseOf = async (ctx: Context, { course_id }: Pick<Activity, 'course_id'>): Promise<Course> =>
  found(await ctx.db.selectFrom('courses').selectAll().where('id', '=', course_id).executeTakeFirst())

/**
 * The list of one person.
 * reader: student for the person of the list, staff for whoever looks at a student, or null for a list of nobody.
 * by: whose ticks this page can change, or null.
 */
export async function listOf(ctx: PersonContext, activity: Activity, userId: number, reader: 'student' | 'staff' | null, by: By | null) {
  const who = await whoTicksIn(ctx, activity)
  const items = await itemsOf(ctx, activity)
  const ticks = (await ticksOf(ctx, items, reader ? [userId] : []))(userId)
  const changes = by && takes(who, by) ? by : null
  const now = new Date()

  // The name of an activity that this person may not know about stays out.
  const linkedIds = items.flatMap((item) => item.linked?.id ?? [])
  const linked = linkedIds.length > 0 ? await ctx.db.selectFrom('activities').selectAll().where('id', '=', oneOf(linkedIds)).execute() : []
  const openable = new Set((await onlyAllowed(linked, (one) => rights.view(ctx, one))).map((one) => one.id))

  return {
    who,
    reader,
    progress: progress(items, ticks, counts(who)),
    items: items.map(({ id, text, kind, due_at, linked }) => {
      const tick = ticks.get(id)
      const isDone = Boolean(tick?.[counts(who)])
      return {
        id,
        text,
        kind,
        due_at,
        isDone,
        /** The box to tick, or null where nobody ticks by hand. */
        box: changes && !linked && kind !== 'heading' ? Boolean(tick?.[changes]) : null,
        isLate: reader !== null && !isDone && !tick?.by_student && due_at !== null && due_at <= now,
        isLinked: linked !== null,
        linked: linked && openable.has(linked.id) ? linked : null,
        byStudent: tick?.by_student ?? null,
        // A student only reads that a teacher did, not who.
        byTeacher: reader === 'staff' && who !== 'student' && tick?.by_teacher ? { at: tick.by_teacher, name: tick.teacher } : null,
      }
    }),
  }
}

/** The list on the page of the activity. A student ticks here when the teacher lets them; everybody else reads. */
export async function readList(ctx: PersonContext, activity: Activity) {
  const learner = await learnsIn(ctx, await courseOf(ctx, activity))
  const list = await listOf(ctx, activity, ctx.user.id, learner ? 'student' : null, isYes(await rights.participate(ctx, activity)) ? 'by_student' : null)
  const { finished, undone } = learner && activity.completion_rule === 'submitted' ? await outOfLine(ctx, activity, [ctx.user.id]) : { finished: [], undone: [] }
  return {
    ...list,
    /** Nothing tells a list when a linked activity is no longer done, so it looks again whenever its student opens it. */
    isOutOfLine: finished.length + undone.length > 0,
    canChange: isYes(await rights.update(ctx, activity)),
  }
}

/** The students this member of staff may see, of the chosen group if any. */
async function studentsIn(ctx: PersonContext, activity: Activity, group: number | null) {
  return ctx.db
    .selectFrom('users')
    .select(['id', 'name', 'email'])
    .where(await studentsWhere(ctx, await courseOf(ctx, activity), 'users.id'))
    .where(await limit(ctx, activity, 'users.id', group))
    .orderBy('name')
    .orderBy('id')
    .execute()
}

export const isStudentHere = async (ctx: PersonContext, activity: Activity, userId: number): Promise<{ id: number; name: string } | undefined> =>
  (await studentsIn(ctx, activity, null)).find((student) => student.id === userId)

const perPage = 50

/** How far every student is with the list. */
export async function readOverview(ctx: PersonContext, activity: Activity, group: number | null, page: number) {
  const menu = await groupMenu(ctx, activity)
  // A group that was deleted or that this person has left is no choice any more.
  const chosen = menu?.groups.some((one) => one.id === group) ? group : null
  const students = await studentsIn(ctx, activity, chosen)
  const shown = students.slice((page - 1) * perPage, page * perPage)
  const [who, items] = [await whoTicksIn(ctx, activity), await itemsOf(ctx, activity)]
  const ticks = await ticksOf(
    ctx,
    items,
    shown.map((student) => student.id),
  )
  return {
    menu,
    group: chosen,
    isEmpty: !items.some((item) => item.kind !== 'heading'),
    page,
    perPage,
    total: students.length,
    students: shown.map(({ id, name }) => ({
      id,
      name,
      progress: progress(items, ticks(id), counts(who)),
      byStudent: who === 'both' ? progress(items, ticks(id), 'by_student') : null,
    })),
  }
}

/** Everyone in the chosen group, as a table. */
export async function overviewTable(ctx: PersonContext, activity: Activity, group: number | null, show: (moment: Date) => Promise<string>) {
  const [who, items, students] = [await whoTicksIn(ctx, activity), await itemsOf(ctx, activity), await studentsIn(ctx, activity, group)]
  const columns = items.filter((item) => item.kind !== 'heading')
  const ticks = await ticksOf(
    ctx,
    items,
    students.map((student) => student.id),
  )
  const rows = await Promise.all(
    students.map(async ({ id, name, email }) => {
      const { done, all } = progress(items, ticks(id), counts(who))
      const cells = columns.map(async (item) => {
        const moment = ticks(id).get(item.id)?.[counts(who)]
        // When an activity was finished can tell whose work it is while names are hidden, so that is not here.
        return moment ? (item.linked ? 'Done' : show(moment)) : ''
      })
      return [name, email, done, all, ...(await Promise.all(cells))]
    }),
  )
  // With a number, because two items may have the same text.
  return { head: ['Name', 'Email', 'Done', 'Out of', ...columns.map((item, i) => `${i + 1}. ${item.text}`)], rows }
}
