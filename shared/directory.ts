import { z } from 'zod'
import { detailsForm, emailField, fieldTypes, fieldVisibilities, nameField, requestForm } from './accounts.ts'
import { upload } from './files.ts'
import { isTimeZone } from './time.ts'

/** The forms for people, cohorts, policies and categories, and the words that server and browser both use. */

const required = 'Fill in this field.'
const text = (max: number) => z.string({ error: required }).trim().max(max, `Use at most ${max} characters.`)
/** Empty becomes null. */
const optional = (max: number) =>
  text(max)
    .nullish()
    .transform((value) => value || null)
const id = z.number().int().min(1)
const search = z.string().trim().max(100).default('')
const page = z.number().int().min(1).max(1_000_000).default(1)
/** What stands in the address can be anything. */
const oneFrom = <Names extends Record<string, string>>(names: Names) =>
  z
    .enum(Object.keys(names) as [keyof Names & string, ...(keyof Names & string)[]])
    .nullable()
    .default(null)
    .catch(null)
const keyOf = <Names extends Record<string, string>>(names: Names) => z.enum(Object.keys(names) as [keyof Names & string, ...(keyof Names & string)[]], 'Choose one from the list.')

/** "1 person", "3 people". */
export const counted = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`
export const people = (count: number): string => counted(count, 'person', 'people')

// ---- People

export const siteRoles = { admin: 'Admin', manager: 'Manager', member: 'Member' } as const
export type SiteRole = keyof typeof siteRoles
const siteRole = keyOf(siteRoles)

export const accountStates = { active: 'Active', invited: 'Email not confirmed', suspended: 'Suspended' } as const
export const awayFilters = { 30: 'More than 30 days ago', 90: 'More than 90 days ago', 365: 'More than a year ago', never: 'Never' } as const
export const userSorts = ['name', 'email', 'last_access_at', 'created_at'] as const

export const userFilters = z.object({
  q: search,
  status: oneFrom(accountStates),
  role: oneFrom(siteRoles),
  cohort: id.nullable().default(null).catch(null),
  away: z
    .union([z.literal('never'), z.coerce.number().int().min(1).max(3650)])
    .nullable()
    .default(null)
    .catch(null),
})
export type UserFilters = z.infer<typeof userFilters>
export const userList = userFilters.extend({ sort: z.enum(userSorts).default('name').catch('name'), dir: z.enum(['asc', 'desc']).default('asc').catch('asc'), page })

export const picked = z.object({ people: z.array(id).min(1, 'Tick at least one person first.').max(100_000) })
export const bulkActions = ['suspend', 'reinstate', 'force', 'erase'] as const
export type BulkAction = (typeof bulkActions)[number]
export const messageForm = z.object({ subject: text(150).min(1, required), text: text(5000).min(1, required) })
export const toCohortForm = z.object({ cohort_id: z.number({ error: 'Choose a cohort.' }).int().min(1) })

const timezone = optional(64).refine((zone) => zone === null || isTimeZone(zone), 'Choose a time zone from the list.')

export const newUserForm = z.object({
  name: nameField,
  email: emailField,
  role: siteRole.default('member'),
  /** Null: the time zone of the site. */
  timezone,
  cohort_id: id.nullable(),
  invite: z.boolean(),
  /** Only without an invitation. Never trimmed. */
  password: z.string().max(1000).default(''),
  must_change: z.boolean(),
  custom: detailsForm.shape.custom,
})
export const userForm = z.object({ name: nameField, email: emailField })
export const roleForm = z.object({ role: siteRole })

// ---- Upload

export const uploadModes = { add: 'Add new people only', update: 'Update existing people only', both: 'Add new people and update existing ones' } as const
export const separators = { ',': 'Comma', ';': 'Semicolon', '\t': 'Tab' } as const
export const uploadForm = z.object({
  file: upload.nullable().refine((file) => file !== null, 'Choose a file.'),
  separator: keyOf(separators),
  mode: keyOf(uploadModes),
  role: siteRole,
  cohort_id: id.nullable(),
  invite: z.boolean(),
})
export type RowAction = 'add' | 'update' | 'skip' | 'error'
export type RowCounts = Record<RowAction, number>
export type UploadRow = { line: number; email: string; name: string; action: RowAction; problems: string[] }

// ---- Cohorts

export const cohortForm = z.object({ name: text(100).min(1, required), code: optional(100), description: optional(5000), visible: z.boolean() })

// ---- Profile fields

export const fieldForm = z
  .object({
    name: text(150).min(1, required),
    shortname: text(50)
      .min(1, required)
      .regex(/^[a-z][a-z0-9_]*$/, 'Use small letters, numbers and _ only, starting with a letter.'),
    type: keyOf(fieldTypes),
    /** One on each line. */
    options: z.string().max(5000, 'Use at most 5000 characters.').default(''),
    visibility: keyOf(fieldVisibilities),
    default_value: text(255).default(''),
    required: z.boolean(),
    locked: z.boolean(),
    on_signup: z.boolean(),
    unique_values: z.boolean(),
  })
  .refine(({ type, options }) => type !== 'menu' || optionsIn(options).length > 0, { path: ['options'], message: required })

/** Without empty lines and doubles. */
export const optionsIn = (lines: string): string[] => [
  ...new Set(
    lines
      .split('\n')
      .map((one) => one.trim())
      .filter(Boolean),
  ),
]
/** A menu, a tick box or a date has too few answers for that. */
export const canBeUnique = (type: string | null): boolean => type === 'text' || type === 'textarea'

// ---- Roles

export const giveRoleForm = z.object({ email: emailField, role: z.enum(['admin', 'manager'], 'Choose one from the list.') })

/** For the page about roles: administrator, manager, teacher, assistant, student. The rules are in server/rights, and a test compares them. */
export const roleAbilities = {
  'Change site settings': [1, 0, 0, 0, 0],
  'Edit, suspend or delete accounts': [1, 0, 0, 0, 0],
  'Add new members': [1, 1, 0, 0, 0],
  'Manage cohorts and categories': [1, 1, 0, 0, 0],
  'Create, delete and restore courses': [1, 1, 0, 0, 0],
  'Enrol teachers': [1, 1, 0, 0, 0],
  'Enrol students and assistants': [1, 1, 1, 0, 0],
  'Change course content and settings': [1, 1, 1, 0, 0],
  'See all work and give marks': [1, 1, 1, 1, 0],
  'Look after forums': [1, 1, 1, 1, 0],
  'Hand in work and take quizzes': [0, 0, 0, 0, 1],
} as const satisfies Record<string, [number, number, number, number, number]>

// ---- Policies

export const policyTypes = { site: 'Site policy', privacy: 'Privacy policy', other: 'Other policy' } as const
export const policyAudiences = { signed_in: 'People who are signed in', everyone: 'Everyone, also visitors who are not signed in' } as const
export const policyStates = { draft: 'Draft', active: 'Active', inactive: 'Inactive' } as const

export const policyForm = z.object({
  title: text(150).min(1, required),
  type: keyOf(policyTypes),
  audience: keyOf(policyAudiences),
  summary: optional(2000),
  body: text(200_000).min(1, required),
  status: keyOf(policyStates),
  optional: z.boolean(),
  /** Nobody is asked to agree again. */
  minor: z.boolean(),
})

// ---- Requests for data

export const newRequestForm = z.object({ email: emailField, ...requestForm.shape })

// ---- Categories and courses

export const categoryForm = z.object({
  parent_id: id.nullable(),
  name: text(150).min(1, required),
  idnumber: optional(100),
  description: optional(20_000),
})

export const courseStates = { shown: 'Shown', hidden: 'Hidden', deleted: 'Deleted' } as const
export const courseSorts = { title: 'Full name', code: 'Short name', newest: 'Newest first' } as const
export const courseList = z.object({
  /** Null: the courses of every category. */
  category: id.nullable().default(null).catch(null),
  q: search,
  status: oneFrom(courseStates),
  sort: keyOf(courseSorts).default('title').catch('title'),
  page,
})
export const moveCoursesForm = z.object({
  courses: z.array(id).min(1, 'Select at least one course.').max(200, 'Select at most 200 courses.'),
  category_id: z.number({ error: 'Choose a category.' }).int().min(1),
})
