import { z } from 'zod'

/** The people of a course: the words and the forms that server and browser both use. */

export const courseRoles = { teacher: 'Teacher', assistant: 'Assistant', student: 'Student' } as const
export type CourseRoleName = keyof typeof courseRoles
export const enrolmentMethods = { manual: 'Manual enrolments', guest: 'Guest access', self: 'Self enrolment', cohort: 'Cohort sync' } as const
export type MethodType = keyof typeof enrolmentMethods
export const enrolmentStates = { active: 'Active', suspended: 'Suspended', not_current: 'Not current' } as const
export type EnrolmentState = keyof typeof enrolmentStates

const id = z.number().int().positive()
const role = z.enum(['teacher', 'assistant', 'student'], 'Choose a role.')
/** Of a field for date and time, or nothing. The server reads it in the time zone of the person. */
const moment = z.string().max(30).nullish()
const whole = (min: number, max: number) => {
  const message = `Enter a whole number from ${min} to ${max}.`
  return z.number({ error: message }).int(message).min(min, message).max(max, message)
}

/* The list */

export const perPage = 20
export const showAll = 2000
/** Days without a visit. */
export const inactivePeriods = [1, 2, 3, 7, 14, 30, 90, 180, 365]

/** Comes from the address of the page, so what makes no sense there counts as nothing. */
const oneOfThese = <const Values extends readonly [string, ...string[]]>(values: Values) =>
  z
    .enum([...values, ''])
    .default('')
    .catch('')
const letter = z
  .string()
  .regex(/^[A-Z]?$/)
  .default('')
  .catch('')

export const participantFilters = z.object({
  search: z.string().max(200).default('').catch(''),
  role: oneOfThese(['teacher', 'assistant', 'student']),
  status: oneOfThese(['active', 'suspended', 'not_current']),
  method: oneOfThese(['manual', 'guest', 'self', 'cohort']),
  /** The id of a group, or none: people without one. */
  group: z
    .string()
    .regex(/^(none|\d{1,15})?$/)
    .default('')
    .catch(''),
  inactive: z
    .number()
    .refine((days) => inactivePeriods.includes(days))
    .nullish()
    .catch(null),
  match: z.enum(['all', 'any']).default('all').catch('all'),
  first: letter,
  last: letter,
})
export type ParticipantFilters = z.infer<typeof participantFilters>

/* Enrolling */

export const maxEmails = 200
const enrolAs = z.object({
  role,
  starts_from: z.enum(['now', 'today', 'course']).default('now'),
  /** Null: no end. */
  duration: whole(1, 3650).nullish(),
  unit: z.enum(['days', 'weeks']).default('days'),
})
export type EnrolAs = z.infer<typeof enrolAs>
export const enrolPeople = enrolAs.extend({ people: z.array(id).min(1, 'Choose at least one person.').max(1000) })
export const enrolByEmail = enrolAs.extend({ emails: z.string().trim().min(1, 'Type at least one email address.').max(20_000, 'Use at most 20000 characters.') })

export const enrolmentForm = z.object({ status: z.enum(['active', 'suspended']), starts_at: moment, ends_at: moment })

export const manyEnrolmentsForm = z
  .object({
    /** Empty: each keeps its own. */
    status: z.enum(['active', 'suspended', '']),
    change_starts: z.boolean(),
    starts_at: moment,
    change_ends: z.boolean(),
    ends_at: moment,
  })
  .refine((form) => form.status !== '' || form.change_starts || form.change_ends, { path: ['status'], message: 'Choose at least one thing to change.' })

/* The ways into a course */

/** Every course has the first three once. A cohort goes by its number. */
export const methodKey = z.union([z.enum(['manual', 'guest', 'self']), id])
export type MethodKey = z.infer<typeof methodKey>

const methodName = z
  .string()
  .trim()
  .max(150, 'Use at most 150 characters.')
  .nullish()
  .transform((name) => name || null)
const secret = (min: number) =>
  z
    .string()
    .trim()
    .max(100, 'Use at most 100 characters.')
    .refine((text) => text === '' || text.length >= min, `Use at least ${min} characters.`)

export const selfForm = z
  .object({
    name: methodName,
    enabled: z.boolean(),
    allow_new: z.boolean(),
    key: secret(6),
    keyless: z.boolean(),
    group_keys: z.boolean(),
    /** Null: no end. */
    duration_days: whole(1, 3650).nullish(),
    notify: z.enum(['no', 'teachers', 'both']),
    notify_days: whole(1, 365),
    opens_at: moment,
    closes_at: moment,
    /** 0: no limit. */
    max_people: whole(0, 100_000).nullish(),
    welcome: z.boolean(),
    welcome_text: z.string().max(5000, 'Use at most 5000 characters.').nullish(),
  })
  .refine((form) => !form.allow_new || form.keyless || form.key !== '', { path: ['key'], message: 'Give a key, or choose that people may join without one.' })

export const guestForm = z.object({ name: methodName, enabled: z.boolean(), password: secret(4) })

export const cohortForm = z.object({
  name: methodName,
  enabled: z.boolean(),
  cohort_id: z.coerce.number({ error: 'Choose a cohort.' }).int().positive('Choose a cohort.'),
  role,
  group_id: z.preprocess((value) => value || null, z.coerce.number().int().positive('Choose a group.').nullable()),
})

/* Trying out a role */

export const roleToTry = z.enum(['student', 'assistant', 'guest'])
export type RoleToTry = z.infer<typeof roleToTry>
/** What each is called. */
export const rolesToTry: Record<RoleToTry, string> = { student: 'Student', assistant: 'Assistant', guest: 'Guest' }

/* How long ago */

const spans: [Intl.RelativeTimeFormatUnit, seconds: number][] = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
]
const words = new Intl.RelativeTimeFormat('en')

/** "3 days ago" */
export function ago(moment: string | Date, now = Date.now()): string {
  const seconds = (now - new Date(moment).getTime()) / 1000
  const [unit, size] = spans.find(([, size]) => seconds >= size) ?? []
  return unit && size ? words.format(-Math.floor(seconds / size), unit) : 'just now'
}
