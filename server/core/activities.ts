import { type Selectable, sql } from 'kysely'
import type { z } from 'zod'
import { type ActivityInput, type CompletionRule, completionLabel, dateErrors, type GroupMode } from '../../shared/course.ts'
import type { DB } from '../db/types.ts'
import { audit } from './audit.ts'
import { cleanRestrictions, forget, restrictionsForForm } from './availability.ts'
import { recheck } from './completion.ts'
import type { Context, PersonContext } from './context.ts'
import { fieldErrors, found, missing } from './errors.ts'
import { files } from './files.ts'
import { all } from './module.ts'
import { nextActivityPosition, reorder } from './outline.ts'
import { settings } from './settings.ts'
import { time } from './time.ts'

export type Course = Selectable<DB['courses']>
export type Section = Selectable<DB['sections']>
export type Activity = Selectable<DB['activities']>

/** also: other pages that belong to it, such as the one of a single attempt under "Reports". */
export type PageLink = { label: string; url: string; also?: string[] }
export type ActivityCategory = 'assessment' | 'collaboration' | 'communication' | 'interactive' | 'resource' | 'other'

/** What a kind of activity supplies. The rest of the platform never checks for a type by name. */
export type ActivityType<Settings = any> = {
  /** Stored in activities.type, so it never changes. */
  key: string
  label: string
  description: string
  /** Name of a Heroicon, such as 'document-text'. */
  icon: string
  /** Groups the activity chooser and colours the icon. */
  category: ActivityCategory
  graded: boolean
  /** The settings a new activity starts with. */
  defaults: Settings
  /** Checks what the form sent. Unknown fields must fall away, as z.object does. */
  settings: z.ZodType<Settings>
  /** The settings of an existing activity, for editing. */
  load(ctx: Context, activity: Activity): Promise<Settings>
  /** Called inside a transaction, on create and on edit. */
  save(ctx: Context, activity: Activity, settings: Settings): Promise<void>
  completionRules: CompletionRule[]
  completionLabel(rule: CompletionRule): string
  /** The names of the dates on the form. */
  dateLabels: { opens_at: string; due_at: string; closes_at: string }
  /** True when the settings form prints the dates itself, so the form has no "Dates" section. */
  placesDates: boolean
  /** Whether a group mode changes what people see here. If not, no form offers one. */
  usesGroups: boolean
  /** True when the content is printed on the course page itself. */
  showsInline: boolean
  /** True when students may read its page before it opens, because the page says when that is. */
  readsEarly: boolean
  /** The pages for staff, as tabs beside "Settings". ctx.user is who looks. */
  staffLinks(activity: Activity, ctx: PersonContext): PageLink[] | Promise<PageLink[]>
  /** What the page around the activity leaves out. The title stays for screen readers. */
  leavesOut?(ctx: Context, activity: Activity): Promise<{ title?: boolean; description?: boolean }>
  /** Which of these activities lead somewhere else at once, by id: the course page then links to /activities/:id/open, and that address is in the http of the module. */
  opensDirectly?(ctx: Context, activityIds: number[]): Promise<Map<number, { newTab: boolean }>>
  /** Who has already handed in, finished or posted something: for the "submitted" completion rule, and because an activity with work is not deleted. */
  submitters(ctx: Context, activity: Activity): Promise<number[]>
  /**
   * Copies the settings of one activity into a new one, inside a transaction. Never copies people's work.
   * Give your own when there are child rows, or text that points at the copied files.
   */
  duplicate(ctx: Context, from: Activity, to: Activity): Promise<void>
  /** Deletes people's work, for "Reset course". */
  reset(ctx: Context, activity: Activity): Promise<void>
  /** Called after the activity got another title, was deleted or came back, when more has to follow. */
  follow?(ctx: Context, activity: Activity, what: 'renamed' | 'deleted' | 'restored'): Promise<void>
  /** Works out the mark again and gives it to gradebook.record(): for everyone, or for one person after staff take back a mark they typed. */
  rescore?(ctx: Context, activity: Activity, userId?: number): Promise<void>
  /** Only on the stand-in for a type whose add-on is turned off or gone. */
  missing?: true
}

type Needed = 'key' | 'label' | 'description' | 'icon' | 'category' | 'defaults' | 'settings' | 'load' | 'save'

/** Everything but the names, the settings and load/save has a default. */
export function defineActivityType<Settings>(given: Pick<ActivityType<Settings>, Needed> & Partial<ActivityType<Settings>>): ActivityType<Settings> {
  const type: ActivityType<Settings> = {
    graded: false,
    completionRules: ['none', 'manual', 'viewed'],
    completionLabel: (rule) => completionLabel(rule, type.graded),
    dateLabels: { opens_at: 'Opens', due_at: 'Due', closes_at: 'Closes' },
    placesDates: false,
    usesGroups: given.category !== 'resource',
    showsInline: false,
    readsEarly: false,
    staffLinks: () => [],
    submitters: peopleWithWork,
    async duplicate(ctx, from, to) {
      for (const file of await files.of(ctx, 'activity', from.id, 'content')) await files.copy(ctx, file, ['activity', to.id])
      await type.save(ctx, to, await type.load(ctx, from))
    },
    reset: async () => {},
    ...given,
  }
  return type
}

/** Whoever handed in, finished an attempt or posted. */
async function peopleWithWork(ctx: Context, { id }: Activity): Promise<number[]> {
  const { rows } = await sql<{ user_id: number }>`
    select user_id from submissions where activity_id = ${id} and status <> 'draft'
    union select user_id from quiz_attempts where activity_id = ${id} and status <> 'in_progress'
    union select posts.user_id from posts join discussions on discussions.id = posts.discussion_id
      where discussions.activity_id = ${id} and posts.deleted_at is null and discussions.deleted_at is null`.execute(ctx.db)
  return rows.map((row) => row.user_id)
}

/** For an activity whose add-on is turned off or not here. It keeps its place and says that it is not available. */
const gone = defineActivityType({
  key: '',
  label: 'Unavailable activity',
  description: 'This activity is not available at the moment.',
  icon: 'puzzle-piece',
  category: 'other',
  defaults: {},
  settings: undefined as never, // there is no form for it
  load: async () => ({}),
  save: async () => {},
  submitters: async () => [],
  // A copy without its settings would do something else as soon as the add-on is back.
  duplicate: async (_, from) => fieldErrors({ type: `${from.title} cannot be copied, because it is not available at the moment.` }),
  missing: true,
})

/** Every type of this site by key. */
export const activityTypes = (): Map<string, ActivityType> => new Map(all('activityTypes').map((type) => [type.key, type]))

/** What can be added: an administrator can turn types off, which leaves existing activities alone. */
export async function offeredTypes(ctx: Context): Promise<ActivityType[]> {
  const off = await settings.get(ctx, 'disabled_activity_types')
  return [...activityTypes().values()].filter((type) => !off.includes(type.key))
}

const offeredType = async (ctx: Context, key: string): Promise<ActivityType> => (await offeredTypes(ctx)).find((type) => type.key === key) ?? missing('Unknown activity type.')

/** The key can come from a URL, so an unknown one is a 404. */
export const activityType = (key: string): ActivityType => activityTypes().get(key) ?? missing('Unknown activity type.')

/** The type of an activity that exists. Never fails: its add-on may be gone, and then the page still has to open. */
export const activityTypeOf = (activity: { type: string }): ActivityType => activityTypes().get(activity.type) ?? { ...gone, key: activity.type }

/** The rules a teacher can choose, with "receive a grade" for every type that can be passed. */
export const completionChoices = ({ completionRules: rules }: ActivityType): CompletionRule[] =>
  rules.includes('passed') ? [...rules.filter((rule) => rule !== 'passed'), 'graded', 'passed'] : rules

/** 404 when it is not there, is deleted, or (with courseId) belongs to another course. */
export async function findActivity(ctx: Context, id: number, courseId?: number): Promise<Activity> {
  let query = ctx.db.selectFrom('activities').selectAll().where('id', '=', id).where('deleted_at', 'is', null)
  if (courseId !== undefined) query = query.where('course_id', '=', courseId)
  return found(await query.executeTakeFirst())
}

// ---- The form of an activity. Callers ask for the right first.

/** Where an activity can go: sections, and the subsections in them. A subsection cannot go inside another. */
export async function places(ctx: Context, courseId: number, type: string) {
  const rows = await ctx.db
    .selectFrom('sections')
    .leftJoin('activities as parent', (join) => join.onRef('parent.id', '=', 'sections.parent_activity_id').on('parent.deleted_at', 'is', null))
    .leftJoin('sections as around', (join) => join.onRef('around.id', '=', 'parent.section_id').on('around.deleted_at', 'is', null))
    .select(['sections.id', 'sections.title', 'sections.position', 'sections.parent_activity_id', 'parent.title as parent_title', 'around.id as around_id'])
    .where('sections.course_id', '=', courseId)
    .where('sections.deleted_at', 'is', null)
    .orderBy(sql`coalesce(around.position, sections.position), around.position is not null, parent.position, sections.id`)
    .execute()
  return rows.filter((row) => row.parent_activity_id === null || (row.around_id !== null && type !== 'subsection'))
}

/** Text printed on the course page needs no name of its own. */
export const namesItself = (type: ActivityType): boolean => type.showsInline && type.key !== 'subsection'

/** The first words of the text, for the course index. */
function nameFrom(intro: string | null, type: ActivityType): string {
  const words = (intro ?? '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>|[*_`#>~|]|^\s*(?:[-+]|\d+\.)\s/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  return (words.length > 50 ? `${words.slice(0, 50).trimEnd()}...` : words) || type.label
}

/** Checks everything the form sent against the type and the course. Throws what is wrong, by field. */
async function checked(ctx: Context, courseId: number, type: ActivityType, input: ActivityInput, selfId?: number) {
  const errors: Record<string, string> = {}
  if (input.title === '' && !namesItself(type)) errors.title = 'Enter a name.'
  if (!(await places(ctx, courseId, type.key)).some((place) => place.id === input.section_id)) errors.section_id = 'Choose a section.'
  if (!completionChoices(type).includes(input.completion_rule)) errors.completion_rule = 'Choose a condition from the list.'
  if (input.grouping_id !== null) {
    const grouping = await ctx.db.selectFrom('groupings').select('id').where('id', '=', input.grouping_id).where('course_id', '=', courseId).executeTakeFirst()
    if (!grouping) errors.grouping_id = 'Choose a grouping.'
  }

  // Only checked settings reach the type, never extra fields sent by the browser.
  const own = await type.settings.safeParseAsync({ ...type.defaults, ...input.settings })
  for (const issue of own.error?.issues ?? []) errors[['settings', ...issue.path].join('.')] ??= issue.message

  const dates = {
    opens_at: await time.toUtc(ctx, input.opens_at, 'opens_at'),
    due_at: await time.toUtc(ctx, input.due_at, 'due_at'),
    closes_at: await time.toUtc(ctx, input.closes_at, 'closes_at'),
  }
  Object.assign(errors, dateErrors(dates))
  if (Object.keys(errors).length > 0) fieldErrors(errors)

  const { section_id: _, settings: __, title, ...plain } = input
  const availability = await cleanRestrictions(ctx, courseId, input.availability, selfId)
  const row = {
    ...plain,
    ...dates,
    title: title || nameFrom(input.intro, type),
    expected_completion_at: await time.toUtc(ctx, input.expected_completion_at, 'expected_completion_at'),
    availability: availability && JSON.stringify(availability),
    updated_at: new Date(),
  }
  return { row, settings: own.data }
}

export async function createActivity(ctx: Context, courseId: number, typeKey: string, input: ActivityInput): Promise<Activity> {
  const type = await offeredType(ctx, typeKey)
  return reorder(ctx, courseId, async (ctx) => {
    const { row, settings } = await checked(ctx, courseId, type, input)
    const place = { course_id: courseId, section_id: input.section_id, position: await nextActivityPosition(ctx, input.section_id) }
    const activity = await ctx.db
      .insertInto('activities')
      .values({ ...row, ...place, type: type.key, created_at: new Date() })
      .returningAll()
      .executeTakeFirstOrThrow()
    forget(ctx)
    await type.save(ctx, activity, settings)
    await audit(ctx, 'activity.created', { subject: ['activity', activity.id], courseId, data: { title: activity.title } })
    return activity
  })
}

export async function changeActivity(ctx: Context, { id, type: typeKey, course_id }: Pick<Activity, 'id' | 'type' | 'course_id'>, input: ActivityInput): Promise<Activity> {
  const type = activityType(typeKey)
  return reorder(ctx, course_id, async (ctx) => {
    const { row, settings } = await checked(ctx, course_id, type, input, id)
    const before = found(await ctx.db.selectFrom('activities').selectAll().where('id', '=', id).where('deleted_at', 'is', null).forUpdate().executeTakeFirst())
    const place = before.section_id === input.section_id ? {} : { section_id: input.section_id, position: await nextActivityPosition(ctx, input.section_id) }
    const activity = await ctx.db
      .updateTable('activities')
      .set({ ...row, ...place })
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirstOrThrow()
    forget(ctx)
    await type.save(ctx, activity, settings)
    if (activity.title !== before.title) await type.follow?.(ctx, activity, 'renamed')
    // After the type has saved, because a new pass mark also decides who is done.
    if (activity.completion_rule !== before.completion_rule) await recheck(ctx, activity)
    await audit(ctx, 'activity.updated', { subject: ['activity', id], courseId: course_id, data: { title: activity.title } })
    return activity
  })
}

/** The empty form of a new activity. */
export async function newActivityForm(ctx: Context, course: Pick<Course, 'id' | 'group_mode' | 'default_grouping_id'>, typeKey: string, sectionId: number): Promise<ActivityInput> {
  const type = await offeredType(ctx, typeKey)
  if (!(await places(ctx, course.id, typeKey)).some((place) => place.id === sectionId)) missing()
  return {
    title: '',
    section_id: sectionId,
    intro: null,
    show_description: false,
    is_visible: true,
    group_mode: course.group_mode as GroupMode,
    grouping_id: course.default_grouping_id,
    opens_at: null,
    due_at: null,
    closes_at: null,
    completion_rule: 'none',
    expected_completion_at: null,
    availability: await restrictionsForForm(ctx, null),
    settings: type.defaults,
  }
}

/** The form of an existing activity, with times in the reader's own time zone. */
export async function activityForm(ctx: Context, activity: Activity): Promise<ActivityInput> {
  const type = activityType(activity.type)
  const local = async (moment: Date | null) => (await time.forInput(ctx, moment)) || null
  return {
    title: activity.title,
    section_id: activity.section_id,
    intro: activity.intro,
    show_description: activity.show_description,
    is_visible: activity.is_visible,
    group_mode: activity.group_mode as GroupMode,
    grouping_id: activity.grouping_id,
    opens_at: await local(activity.opens_at),
    due_at: await local(activity.due_at),
    closes_at: await local(activity.closes_at),
    completion_rule: activity.completion_rule as CompletionRule,
    expected_completion_at: await local(activity.expected_completion_at),
    availability: await restrictionsForForm(ctx, activity.availability),
    settings: { ...type.defaults, ...(await type.load(ctx, activity)) },
  }
}
