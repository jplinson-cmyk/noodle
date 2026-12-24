import { TRPCError } from '@trpc/server'
import { type AssignmentSettings, assignmentDefaults, assignmentSettings, extensions, fixedOnceUsed } from '../../../shared/assignments.ts'
import { type Activity, defineActivityType } from '../../core/activities.ts'
import { copyForms } from '../../core/advanced-grading.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { FieldErrors, fieldErrors, found } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { itemFor, updateItem } from '../../core/gradebook.ts'
import { isCurrent } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { activity as activityRight, isYes } from '../../rights/index.ts'
import { deleteAll } from './submissions.ts'

export const assignmentType = defineActivityType<AssignmentSettings>({
  key: 'assignment',
  label: 'Assignment',
  description: 'Students write or upload work, and staff mark it.',
  icon: 'clipboard-document-check',
  category: 'assessment',
  graded: true,
  defaults: assignmentDefaults,
  settings: assignmentSettings,
  dateLabels: { opens_at: 'Allow submissions from', due_at: 'Due date', closes_at: 'Cut-off date' },
  completionRules: ['none', 'manual', 'viewed', 'submitted', 'passed'],
  readsEarly: true,
  load,
  save,
  async staffLinks(activity, ctx) {
    const at = `/activities/${activity.id}`
    const list = { label: 'Submissions', url: `${at}/submissions` }
    if (!isYes(await activityRight.update(ctx, activity))) return [list]
    const method = await ctx.db.selectFrom('assignments').select('grading_method').where('activity_id', '=', activity.id).executeTakeFirst()
    return [
      list,
      ...(method?.grading_method === 'simple' ? [] : [{ label: 'Advanced grading', url: `${at}/grading-form` }]),
      { label: 'Overrides', url: `${at}/assignment-overrides` },
    ]
  },
  submitters,
  async duplicate(ctx, from, to) {
    for (const file of await files.of(ctx, 'activity', from.id, 'content')) await files.copy(ctx, file, ['activity', to.id])
    await save(ctx, to, await load(ctx, from))
    await copyForms(ctx, from.id, to.id)
  },
  reset: (ctx, { id }) => deleteAll(ctx, id),
})

async function load(ctx: Context, activity: Activity): Promise<AssignmentSettings> {
  const own = found(await ctx.db.selectFrom('assignments').selectAll().where('activity_id', '=', activity.id).executeTakeFirst())
  const { activity_id, created_at, updated_at, revealed_at, ...columns } = own
  const { type, scale_id, max_points, pass_points, category_id } = await itemFor(ctx, activity)
  return {
    ...columns,
    extra_files: [],
    remove_files: [],
    file_types: own.file_types ?? '',
    reopen: own.reopen as AssignmentSettings['reopen'],
    grading_method: own.grading_method as AssignmentSettings['grading_method'],
    remind_at: (await time.forInput(ctx, own.remind_at)) || null,
    grade_type: type === 'value' || type === 'scale' ? type : 'none',
    scale_id,
    max_points,
    pass_points,
    category_id,
  }
}

async function save(ctx: Context, activity: Activity, settings: AssignmentSettings): Promise<void> {
  const { extra_files, remove_files, grade_type, scale_id, max_points, pass_points, category_id, ...own } = settings
  const isValue = grade_type === 'value'
  const before = await ctx.db.selectFrom('assignments').select(fixedOnceUsed).where('activity_id', '=', activity.id).executeTakeFirst()
  const changed = before && fixedOnceUsed.filter((field) => before[field] !== own[field])
  if (changed?.length && (await isUsed(ctx, activity))) {
    fieldErrors(Object.fromEntries(changed.map((field) => [`settings.${field}`, 'There is work or a grade already, so this cannot change any more.'])))
  }

  const now = new Date()
  const row = {
    ...own,
    grading_method: isValue ? own.grading_method : 'simple',
    file_types: extensions(own.file_types).join(', ') || null,
    remind_at: await time.toUtc(ctx, own.remind_at, 'settings.remind_at'),
    allocation: own.workflow && own.allocation,
    team_all_submit: own.team_submission && own.team_all_submit,
    updated_at: now,
  }
  await ctx.db
    .insertInto('assignments')
    .values({ ...row, activity_id: activity.id, created_at: now })
    .onConflict((conflict) => conflict.column('activity_id').doUpdateSet(row))
    .execute()

  const old = await files.of(ctx, 'activity', activity.id, 'content')
  await files.remove(ctx, ...old.filter((file) => remove_files.includes(file.id)))
  if (extra_files.length > 0) {
    const course = found(await ctx.db.selectFrom('courses').select('max_upload_mb').where('id', '=', activity.course_id).executeTakeFirst())
    // Uploads only come from a form, and somebody sent it.
    for (const upload of extra_files)
      await files.store(ctx as PersonContext, { to: ['activity', activity.id], collection: 'content', upload, course, field: 'settings.extra_files' })
  }

  await inSettings(async () =>
    updateItem(ctx, await itemFor(ctx, activity), {
      type: grade_type,
      scale_id: grade_type === 'scale' ? scale_id : null,
      category_id,
      pass_points: isValue ? pass_points : null,
      ...(isValue && { max_points }),
      // The workflow decides for each student, so the item itself is open.
      ...(own.workflow && !before?.workflow && { is_visible: true }),
    }),
  )
}

/** Marks count, too: turning the workflow on would show the hidden ones to students. */
export async function isUsed(ctx: Context, activity: Activity): Promise<boolean> {
  const work = await ctx.db.selectFrom('submissions').select('id').where('activity_id', '=', activity.id).limit(1).executeTakeFirst()
  if (work) return true
  const { id } = await itemFor(ctx, activity)
  return (await ctx.db.selectFrom('grades').select('id').where('grade_item_id', '=', id).where('points', 'is not', null).limit(1).executeTakeFirst()) !== undefined
}

/** The gradebook names its own fields; the form has them under `settings`, and the type of the grade as "grade_type". */
async function inSettings<Value>(work: () => Promise<Value>): Promise<Value> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof TRPCError && error.cause instanceof FieldErrors)) throw error
    return fieldErrors(Object.fromEntries(Object.entries(error.cause.fields).map(([name, message]) => [`settings.${name === 'type' ? 'grade_type' : name}`, message])))
  }
}

/** Every member of a group that has handed in counts. */
async function submitters(ctx: Context, activity: Activity): Promise<number[]> {
  const members = ctx.db
    .selectFrom('submissions')
    .innerJoin('group_members', 'group_members.group_id', 'submissions.group_id')
    .innerJoin('enrolments', (join) => join.onRef('enrolments.user_id', '=', 'group_members.user_id').on('enrolments.course_id', '=', activity.course_id))
    .select('group_members.user_id')
    .where('submissions.activity_id', '=', activity.id)
    .where('submissions.status', '!=', 'draft')
    .where('enrolments.role', '=', 'student')
    .where(isCurrent())
  const rows = await ctx.db
    .selectFrom('submissions')
    .select('user_id')
    .where('activity_id', '=', activity.id)
    .where('status', '!=', 'draft')
    .where('group_id', 'is', null)
    .union(members)
    .execute()
  return rows.map((row) => row.user_id)
}
