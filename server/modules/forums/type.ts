import { sql } from 'kysely'
import { type ForumSettings, forumSettings, newForum } from '../../../shared/forums.ts'
import { type Activity, type Course, defineActivityType, type Section } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { FieldErrors, fieldErrors } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { closeColumn, findColumn, type ItemData, openColumn, updateItem } from '../../core/gradebook.ts'
import { nextActivityPosition } from '../../core/outline.ts'
import { time } from '../../core/time.ts'
import { finishers, keepSingle, singleOf } from './discussions.ts'
import { gradeTypeOf, modeOf, readForum, readGradeType } from './forum.ts'
import { rescore } from './ratings.ts'

/** What no column holds is worked out or stands in the gradebook. */
const columnsOf = ({ grade_type, scale_id, pass_points, ...columns }: ForumSettings) => columns

export const forumType = defineActivityType<ForumSettings>({
  key: 'forum',
  label: 'Forum',
  description: 'A place to ask, answer and discuss, or a board for announcements.',
  icon: 'chat-bubble-left-right',
  category: 'communication',
  completionRules: ['none', 'manual', 'viewed', 'submitted'],
  defaults: newForum,
  settings: forumSettings,

  async load(ctx, activity) {
    const [forum, column] = await Promise.all([readForum(ctx, activity.id), findColumn(ctx, activity.id)])
    if (!forum) return newForum
    const { activity_id: _, created_at, updated_at, ...columns } = forum
    return {
      ...(columns as unknown as ForumSettings),
      rating_from: (await time.forInput(ctx, forum.rating_from)) || null,
      rating_to: (await time.forInput(ctx, forum.rating_to)) || null,
      grade_type: gradeTypeOf(forum, column),
      scale_id: column?.scale_id ?? null,
      pass_points: column?.pass_points ?? null,
    }
  },

  save: (ctx, activity, settings) => save(ctx, activity, settings, ctx.user?.id),

  async staffLinks({ id }, ctx) {
    const forum = await readForum(ctx, id)
    if (!forum) return []
    return [
      ...((await readGradeType(ctx, forum)) === 'none' ? [] : [{ label: 'Grade people', url: `/activities/${id}/grade-people` }]),
      ...(modeOf(forum) === 'disabled' ? [] : [{ label: 'Subscribers', url: `/activities/${id}/subscribers` }]),
    ]
  },

  submitters: async (ctx, activity) => {
    const forum = await readForum(ctx, activity.id)
    return forum ? finishers(ctx, forum) : []
  },

  /** Settings only. A single discussion is copied with its opening post, because it belongs to the forum itself. */
  async duplicate(ctx, from, to) {
    for (const file of await files.of(ctx, 'activity', from.id, 'content')) await files.copy(ctx, file, ['activity', to.id])
    // Planned work, such as copying a course, has no person.
    await save(ctx, to, await forumType.load(ctx, from), ctx.user?.id ?? (await singleOf(ctx, from.id))?.user_id)
  },

  /** Discussions stay on record but nobody sees them any more. Marks and completion belong to other parts. */
  async reset(ctx, activity) {
    const [forum, single] = await Promise.all([readForum(ctx, activity.id), singleOf(ctx, activity.id)])
    await ctx.db.updateTable('discussions').set({ deleted_at: new Date() }).where('activity_id', '=', activity.id).where('deleted_at', 'is', null).execute()
    const author = ctx.user?.id ?? single?.user_id
    if (forum?.type === 'single' && author) await keepSingle(ctx, { activity, forum, staff: true }, author)
  },

  /** The course page changes the name without the settings. */
  async follow(ctx, activity, what) {
    const forum = await readForum(ctx, activity.id)
    if (what === 'renamed' && forum?.type === 'single' && ctx.user) await keepSingle(ctx, { activity, forum, staff: true }, ctx.user.id)
  },

  rescore,
})

async function save(ctx: Context, activity: Activity, settings: ForumSettings, authorId: number | undefined): Promise<void> {
  const before = await readForum(ctx, activity.id)
  if (settings.type === 'single') {
    const number = await discussionsIn(ctx, activity.id)
    if (number > 1) fieldErrors({ 'settings.type': 'This forum already has several discussions, so it cannot become a single discussion.' })
    // Its opening post would be overwritten with the description of the forum.
    if (number === 1 && before?.type !== 'single') {
      fieldErrors({ 'settings.type': 'This forum already has a discussion, so it cannot become a single discussion. Remove the discussion first.' })
    }
  }

  const values = {
    ...columnsOf(settings),
    grade_max: settings.grade_type === 'value' ? settings.grade_max : null,
    rating_from: await time.toUtc(ctx, settings.rating_from, 'settings.rating_from'),
    rating_to: await time.toUtc(ctx, settings.rating_to, 'settings.rating_to'),
    updated_at: new Date(),
  }
  const forum = await ctx.db
    .insertInto('forums')
    .values({ ...values, activity_id: activity.id, created_at: new Date() })
    .onConflict((row) => row.column('activity_id').doUpdateSet(values))
    .returningAll()
    .executeTakeFirstOrThrow()

  if (forum.type === 'single' && authorId) await keepSingle(ctx, { activity, forum, staff: true }, authorId)
  await saveColumn(ctx, activity, settings)
  // A new maximum has done this already.
  if (before && (before.rating_aggregate !== forum.rating_aggregate || before.rating_roles === 'none')) await rescore(ctx, activity)
}

/** The one mark of a forum: from ratings, typed for the whole forum, or none. */
async function saveColumn(ctx: Context, activity: Activity, settings: ForumSettings): Promise<void> {
  const rated = settings.rating_roles !== 'none'
  const { grade_type, grade_max, scale_id, pass_points, rating_max } = settings
  const item: ItemData | null = rated
    ? { type: 'value', max_points: rating_max }
    : grade_type === 'value'
      ? { type: 'value', max_points: grade_max ?? undefined, pass_points: pass_points ?? null }
      : grade_type === 'scale'
        ? { type: 'scale', scale_id, pass_points: null }
        : null
  if (!item) return closeColumn(ctx, activity, 'This forum has no mark any more, so nobody can receive a grade.')

  const names: Record<string, string> = rated ? { type: 'rating_roles', max_points: 'rating_max' } : { type: 'grade_type', max_points: 'grade_max' }
  try {
    await updateItem(ctx, await openColumn(ctx, activity), item)
  } catch (error) {
    // The gradebook speaks of its own fields, and the form has others.
    const { cause } = error as Error
    if (!(cause instanceof FieldErrors)) throw error
    fieldErrors(Object.fromEntries(Object.entries(cause.fields).map(([field, text]) => [`settings.${names[field] ?? field}`, text])))
  }
}

const discussionsIn = async (ctx: Context, activityId: number): Promise<number> =>
  (
    await ctx.db
      .selectFrom('discussions')
      .select(sql<number>`count(*)`.as('number'))
      .where('activity_id', '=', activityId)
      .where('deleted_at', 'is', null)
      .executeTakeFirstOrThrow()
  ).number

/** The board every new course starts with. For the module courses, inside the transaction that creates the course. */
export async function addAnnouncements(ctx: Context, course: Pick<Course, 'id'>, section: Pick<Section, 'id'>): Promise<Activity> {
  const activity = await ctx.db
    .insertInto('activities')
    .values({
      course_id: course.id,
      section_id: section.id,
      type: forumType.key,
      title: 'Announcements',
      position: await nextActivityPosition(ctx, section.id),
      created_at: new Date(),
      updated_at: new Date(),
    })
    .returningAll()
    .executeTakeFirstOrThrow()
  await forumType.save(ctx, activity, { ...newForum, students_can_start: false, subscription_mode: 'forced' })
  return activity
}
