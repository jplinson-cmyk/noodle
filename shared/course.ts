import { z } from 'zod'

/** What server and browser both know about the rules of a course. */

export const completionRules = ['none', 'manual', 'viewed', 'submitted', 'graded', 'passed'] as const
export type CompletionRule = (typeof completionRules)[number]

/** What a student has to do. Shown on the form, the course page and the activity. */
export function completionLabel(rule: CompletionRule, graded = false): string {
  return {
    none: 'None',
    manual: 'Mark it as done',
    viewed: 'View the activity',
    submitted: graded ? 'Make a submission' : 'Post or answer at least once',
    graded: 'Receive a grade',
    passed: 'Receive a passing grade',
  }[rule]
}

export const groupModes = ['none', 'separate', 'visible'] as const
export type GroupMode = (typeof groupModes)[number]
export const groupModeLabels: Record<GroupMode, string> = { none: 'No groups', separate: 'Separate groups', visible: 'Visible groups' }

export const groupVisibilities = ['all', 'members', 'own', 'none'] as const
export type GroupVisibility = (typeof groupVisibilities)[number]
export const groupVisibilityLabels: Record<GroupVisibility, string> = {
  all: 'Visible to everyone',
  members: 'Only visible to members',
  own: 'Only see own membership',
  none: 'Not visible',
}

/** What an activity is for one student. restricted: may be seen, not opened. */
export type ActivityState = 'hidden' | 'not_yet_open' | 'restricted' | 'open' | 'closed'

// ---- Restrict access

export const completionStates = ['complete', 'incomplete', 'passed', 'failed'] as const
export const profileFields = ['name', 'email', 'city', 'country', 'timezone'] as const
export const profileFieldLabels: Record<(typeof profileFields)[number], string> = {
  name: 'name',
  email: 'email address',
  city: 'town or city',
  country: 'country code',
  timezone: 'timezone',
}
export const operators = ['contains', 'not_contains', 'equals', 'starts', 'ends', 'empty', 'not_empty'] as const
export const operatorLabels: Record<(typeof operators)[number], string> = {
  contains: 'Contains',
  not_contains: 'Does not contain',
  equals: 'Is equal to',
  starts: 'Starts with',
  ends: 'Ends with',
  empty: 'Is empty',
  not_empty: 'Is not empty',
}
/** Without a value to compare with. */
const alone: readonly string[] = ['empty', 'not_empty']

/** Sets inside sets inside the main one. */
export const maxRestrictionDepth = 2
const maxRestrictions = 20

const emptyIsNull = (value: unknown) => (value === '' || value === undefined ? null : value)
const id = (message: string) => z.coerce.number({ error: message }).int(message).positive(message)
const show = z.boolean().default(true)
/** What <input type="datetime-local"> gives. */
const localTime = (message: string) =>
  z
    .string({ error: message })
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, message)
    // Date.UTC would turn 30 February into March.
    .refine((value) => !Number.isNaN(Date.parse(`${value}Z`)) && new Date(`${value}Z`).toISOString().startsWith(value), message)
const percent = z.preprocess(
  emptyIsNull,
  z.coerce.number({ error: 'Enter a number.' }).min(0, 'Enter a number from 0 to 100.').max(100, 'Enter a number from 0 to 100.').nullable(),
)

/**
 * The stored form of "Restrict access". `show` is the eye: whether people who do not meet it may know about it.
 * `at` is UTC when stored, and the reader's own time in a form.
 */
export type Restriction =
  | { type: 'completion'; show: boolean; activity_id: number; state: (typeof completionStates)[number] }
  | { type: 'date'; show: boolean; direction: 'from' | 'until'; at: string }
  | { type: 'grade'; show: boolean; item: number | 'total'; min: number | null; max: number | null }
  | { type: 'group'; show: boolean; group_id: number | null }
  | { type: 'grouping'; show: boolean; grouping_id: number }
  | { type: 'profile'; show: boolean; field: (typeof profileFields)[number]; operator: (typeof operators)[number]; value: string }
  | ({ type: 'set' } & RestrictionSet)
export type RestrictionSet = { must: boolean; match: 'all' | 'any'; show: boolean; conditions: Restriction[] }

const single = [
  z.object({ type: z.literal('completion'), show, activity_id: id('Choose an activity.'), state: z.enum(completionStates) }),
  z.object({ type: z.literal('date'), show, direction: z.enum(['from', 'until']), at: localTime('Enter a date and time.') }),
  z
    .object({ type: z.literal('grade'), show, item: z.union([z.literal('total'), id('Choose a grade.')], { error: 'Choose a grade.' }), min: percent, max: percent })
    .refine((grade) => grade.min === null || grade.max === null || grade.max > grade.min, { path: ['max'], error: 'The upper limit must be more than the lower one.' }),
  z.object({ type: z.literal('group'), show, group_id: z.preprocess(emptyIsNull, id('Choose a group.').nullable()) }),
  z.object({ type: z.literal('grouping'), show, grouping_id: id('Choose a grouping.') }),
  z
    .object({ type: z.literal('profile'), show, field: z.enum(profileFields), operator: z.enum(operators), value: z.string().max(200).default('') })
    .refine((field) => field.value !== '' || alone.includes(field.operator), { path: ['value'], error: 'Enter a value.' }),
] as const

const set = (condition: z.ZodType<Restriction>) =>
  z.object({
    must: z.boolean().default(true),
    match: z.enum(['all', 'any']).default('all'),
    show,
    conditions: z.array(condition).max(maxRestrictions, `Use at most ${maxRestrictions} restrictions in one set.`),
  })
const unknownType = { error: 'Choose a restriction from the list.' }
const orSet = (inner: z.ZodType<Restriction>): z.ZodType<Restriction> =>
  z.discriminatedUnion(
    'type',
    [
      ...single,
      set(inner)
        .extend({ type: z.literal('set') })
        .refine((child) => child.conditions.length > 0, { error: 'Add a restriction to this set or remove it.' }),
    ],
    unknownType,
  )

/** What the editor sends. No recursion, so a set can only be as deep as allowed. */
export const restrictionSet: z.ZodType<RestrictionSet> = set(orSet(orSet(z.discriminatedUnion('type', single, unknownType))))

export const noRestrictions: RestrictionSet = { must: true, match: 'all', show: true, conditions: [] }

/** The empty fields of a new restriction in the editor. Empty choices are '' until somebody chooses. */
export function blankRestriction(type: Restriction['type'], today: string): Record<string, unknown> {
  const fields: Record<Restriction['type'], Record<string, unknown>> = {
    completion: { activity_id: '', state: 'complete' },
    date: { direction: 'from', at: `${today}T00:00` },
    grade: { item: '', min: '', max: '' },
    group: { group_id: '' },
    grouping: { grouping_id: '' },
    profile: { field: 'email', operator: 'contains', value: '' },
    set: { must: true, match: 'all', conditions: [] },
  }

  return { type, show: true, ...fields[type] }
}

/** "Must match all" and "must not match any" need every condition to go one way, so each has its own eye. */
export const eachHasAnEye = (of: Pick<RestrictionSet, 'must' | 'match'>): boolean => of.must === (of.match === 'all')

// ---- The form of an activity

const optionalTime = z.preprocess(emptyIsNull, localTime('Enter a date and time.').nullable())

/** The fields every activity shares. `settings` is checked by the type of the activity. */
export const activityInput = z.object({
  title: z.string().trim().max(200, 'Use at most 200 characters.'),
  section_id: id('Choose a section.'),
  intro: z.preprocess(emptyIsNull, z.string().max(50_000, 'Use at most 50000 characters.').nullable()),
  show_description: z.boolean().default(false),
  is_visible: z.boolean().default(true),
  group_mode: z.enum(groupModes).default('none'),
  grouping_id: z.preprocess(emptyIsNull, id('Choose a grouping.').nullable()),
  opens_at: optionalTime,
  due_at: optionalTime,
  closes_at: optionalTime,
  completion_rule: z.enum(completionRules).default('none'),
  /** Puts the activity on the timeline of students who have not finished it. */
  expected_completion_at: optionalTime,
  availability: restrictionSet.nullish(),
  settings: z.record(z.string(), z.unknown()).default({}),
})
export type ActivityInput = z.infer<typeof activityInput>

/** What is wrong with the order of the dates, by field. */
export function dateErrors({ opens_at: opens, due_at: due, closes_at: closes }: Record<'opens_at' | 'due_at' | 'closes_at', Date | null>): Record<string, string> {
  const errors: Record<string, string> = {}
  if (opens && due && due <= opens) errors.due_at = 'The due date must be after the opening date.'
  if (closes && due && closes < due) errors.closes_at = 'The closing date cannot be before the due date.'
  else if (closes && opens && closes <= opens) errors.closes_at = 'The closing date must be after the opening date.'
  return errors
}

// ---- Sections

const dayLength = 86_400_000
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** The calendar day at this moment in this time zone, as a UTC midnight to count days with. */
const dayIn = (zone: string, at: Date): number => Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(at)}T00:00:00Z`)
const dayLabel = (day: number): string => `${new Date(day).getUTCDate()} ${months[new Date(day).getUTCMonth()]}`

type SectionPlace = { position: number; parent_activity_id: number | null }
type CourseCalendar = { format: string; starts_at: Date | string | null }

/** Position 0 is the General section: always first, always shown, never moved or deleted. */
export const isGeneral = (section: SectionPlace): boolean => section.position === 0 && section.parent_activity_id === null

/** The first and the last of the seven days a section of a weekly course stands for, in the reader's time zone. */
function week(section: SectionPlace, course: CourseCalendar, zone: string): { first: number; last: number } | null {
  if (section.position < 1 || section.parent_activity_id !== null || course.format !== 'weekly' || !course.starts_at) return null
  const first = dayIn(zone, new Date(course.starts_at)) + (section.position - 1) * 7 * dayLength
  return { first, last: first + 6 * dayLength }
}

/** An empty title means "use the default name", which follows the position and the format of the course. */
export function sectionTitle(section: SectionPlace & { title: string }, course: CourseCalendar, zone: string, parentTitle?: string | null): string {
  if (section.title.trim() !== '') return section.title
  if (isGeneral(section)) return 'General'
  // The inside of a subsection goes by the name of the subsection.
  if (section.parent_activity_id !== null) return parentTitle ?? 'Section'
  const days = week(section, course, zone)
  return days ? `${dayLabel(days.first)} - ${dayLabel(days.last)}` : `Section ${section.position}`
}

/** Marked by the teacher or, in a weekly course, this week. */
export function isCurrentSection(section: SectionPlace & { is_highlighted: boolean }, course: CourseCalendar, zone: string, now = new Date()): boolean {
  const days = week(section, course, zone)
  const today = dayIn(zone, now)
  return days ? today >= days.first && today <= days.last : section.is_highlighted
}

// ---- Finishing a course

/** courses.completion_criteria. Null there means every tracked activity. A part that is left out does not count. */
export type CompletionCriteria = {
  match: 'all' | 'any'
  activities?: { match: 'all' | 'any'; ids: number[] | null } | null
  /** UTC. */
  date?: string | null
  /** Percent of the course total. */
  grade?: number | null
  self?: boolean
}

/** badges.criteria */
export type BadgeCriteria = {
  /** A person gives it by hand. */
  manual?: boolean
  /** Finish the course. */
  course?: boolean
  activities?: number[]
  /** Every activity, not just one. */
  all?: boolean
}
