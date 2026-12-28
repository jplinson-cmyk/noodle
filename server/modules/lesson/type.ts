import { TRPCError } from '@trpc/server'
import { completionLabel } from '../../../shared/course.ts'
import { type LessonSettings, lessonDefaults, lessonSettings } from '../../../shared/lesson.ts'
import { type Activity, activityTypes, defineActivityType } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { FieldErrors, fieldErrors, found } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import * as gradebook from '../../core/gradebook.ts'
import { encrypt } from '../../core/secret.ts'
import { isYes, activity as rights } from '../../rights/index.ts'
import * as attempts from './attempts.ts'
import { copyPages } from './pages.ts'

/** What the end of a lesson can lead to: any other activity with a page of its own. */
export function nextChoices(ctx: Context, courseId: number, except: number | null): Promise<{ id: number; title: string }[]> {
  const inline = [...activityTypes().values()].flatMap((type) => (type.showsInline ? type.key : []))
  return (
    ctx.db
      .selectFrom('activities')
      .select(['id', 'title'])
      .where('course_id', '=', courseId)
      .where('deleted_at', 'is', null)
      // The empty text, because SQL takes no empty list.
      .where('type', 'not in', ['', ...inline])
      .where('id', '!=', except ?? 0)
      .orderBy('title')
      .orderBy('id')
      .execute()
  )
}

export const mediaOf = async (ctx: Context, activityId: number) => (await files.of(ctx, 'activity', activityId, 'content'))[0] ?? null

async function save(ctx: Context, activity: Activity, settings: LessonSettings): Promise<void> {
  const { requires_password, password, max_points, pass_points, next_activity_id, media, removes_media, ...own } = settings
  const before = await ctx.db.selectFrom('lessons').select(['password', 'is_practice', 'retake_grading']).where('activity_id', '=', activity.id).executeTakeFirst()

  const secret = !requires_password ? null : password ? encrypt(password) : (before?.password ?? fieldErrors({ 'settings.password': 'Type a password, or switch it off.' }))
  if (next_activity_id !== null && !(await nextChoices(ctx, activity.course_id, activity.id)).some((one) => one.id === next_activity_id)) {
    fieldErrors({ 'settings.next_activity_id': 'Choose one of the activities in the list.' })
  }

  const now = new Date()
  const row = { ...own, password: secret, next_activity_id, updated_at: now }
  await ctx.db
    .insertInto('lessons')
    .values({ ...row, activity_id: activity.id, created_at: now })
    .onConflict((conflict) => conflict.column('activity_id').doUpdateSet(row))
    .execute()

  if (media || removes_media) {
    const old = await files.of(ctx, 'activity', activity.id, 'content')
    if (media) {
      const course = found(await ctx.db.selectFrom('courses').select('max_upload_mb').where('id', '=', activity.course_id).executeTakeFirst())
      await files.store(ctx as PersonContext, { to: ['activity', activity.id], collection: 'content', upload: media, course, field: 'settings.media' })
    }
    await files.remove(ctx, ...old)
  }

  if (own.is_practice) return gradebook.closeColumn(ctx, activity, 'A practice lesson has no grade. Choose another completion rule.')
  await inSettings(async () => gradebook.updateItem(ctx, await gradebook.openColumn(ctx, activity), { max_points, pass_points }))
  // updateItem has done it already when the maximum changed.
  if (before && (before.is_practice || before.retake_grading !== own.retake_grading)) await attempts.rescore(ctx, activity)
}

/** The gradebook names its own fields; the form has them under `settings`. */
async function inSettings<Value>(work: () => Promise<Value>): Promise<Value> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof TRPCError && error.cause instanceof FieldErrors)) throw error
    return fieldErrors(Object.fromEntries(Object.entries(error.cause.fields).map(([name, message]) => [`settings.${name}`, message])))
  }
}

const columns = [
  'shows_progress',
  'shows_score',
  'shows_menu',
  'menu_min_percent',
  'default_feedback',
  'time_limit_minutes',
  'allows_review',
  'offers_retry',
  'max_tries',
  'after_correct',
  'pages_to_show',
  'is_practice',
  'custom_scoring',
  'allows_retakes',
  'retake_grading',
  'min_questions',
] as const

async function load(ctx: Context, activity: Activity): Promise<LessonSettings> {
  const { password, next_id, ...own } = found(
    await ctx.db
      .selectFrom('lessons')
      .leftJoin('activities as next', (join) => join.onRef('next.id', '=', 'lessons.next_activity_id').on('next.deleted_at', 'is', null))
      .select([...columns, 'password', 'next.id as next_id'])
      .where('lessons.activity_id', '=', activity.id)
      .executeTakeFirst(),
  )
  const item = await gradebook.findColumn(ctx, activity.id)
  return {
    ...own,
    after_correct: own.after_correct as LessonSettings['after_correct'],
    retake_grading: own.retake_grading as LessonSettings['retake_grading'],
    requires_password: password !== null,
    password: '',
    max_points: item?.max_points ?? 100,
    pass_points: item?.pass_points ?? null,
    next_activity_id: next_id,
    media: null,
    removes_media: false,
  }
}

export const lessonType = {
  ...defineActivityType<LessonSettings>({
    key: 'lesson',
    label: 'Lesson',
    description: 'Pages with text and questions. Each answer decides which page comes next.',
    icon: 'map',
    category: 'interactive',
    graded: true,
    defaults: lessonDefaults,
    settings: lessonSettings,
    load,
    save,
    completionRules: ['none', 'manual', 'viewed', 'submitted', 'passed'],
    completionLabel: (rule) => (rule === 'submitted' ? 'Go through the activity to the end' : completionLabel(rule, true)),
    async staffLinks(activity, ctx) {
      const at = `/activities/${activity.id}/lesson`
      const [mayEdit, essay] = await Promise.all([
        rights.update(ctx, activity),
        ctx.db
          .selectFrom('lesson_pages')
          .select('id')
          .where('activity_id', '=', activity.id)
          .where('type', '=', 'essay')
          .where('deleted_at', 'is', null)
          .limit(1)
          .executeTakeFirst(),
      ])
      return [
        ...(isYes(mayEdit) ? [{ label: 'Edit pages', url: `${at}/pages` }] : []),
        { label: 'Reports', url: `${at}/reports`, also: [`${at}/attempts`] },
        ...(essay ? [{ label: 'Mark essays', url: `${at}/essays` }] : []),
      ]
    },
    submitters: attempts.submitters,
    async duplicate(ctx, from, to) {
      const settings = await load(ctx, from)
      // Another course has its own activities.
      await save(ctx, to, { ...settings, requires_password: false, next_activity_id: from.course_id === to.course_id ? settings.next_activity_id : null })
      await ctx.db
        .updateTable('lessons')
        .set((eb) => ({ password: eb.selectFrom('lessons as old').select('old.password').where('old.activity_id', '=', from.id) }))
        .where('activity_id', '=', to.id)
        .execute()
      for (const file of await files.of(ctx, 'activity', from.id, 'content')) await files.copy(ctx, file, ['activity', to.id])
      await copyPages(ctx, from.id, to.id)
    },
    reset: attempts.eraseAll,
  }),
  /** The gradebook asks for it after a new maximum and after a typed mark was cleared. */
  rescore: attempts.rescore satisfies gradebook.Rescore,
}
