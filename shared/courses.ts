import { z } from 'zod'
import { groupModes } from './course.ts'
import { upload } from './files.ts'

/** What server and browser both know about the pages around a course: its settings, joining, completion, copying and resetting. */

export const courseFormats = { sections: 'Custom sections', weekly: 'Weekly sections', single: 'Single activity' } as const
export const courseLayouts = { all: 'Show all sections on one page', one: 'Show one section per page' } as const

/** courses.format_options */
export type FormatOptions = { layout?: keyof typeof courseLayouts; activity_id?: number | null }

/** The limits in MB that a course can choose from. One that is not below the limit of the site would change nothing. */
export const uploadSizes = (siteMb: number): number[] => [1, 2, 5, 10, 20, 50, 100, 200, 500].filter((size) => size < siteMb)

const emptyIsNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value)
const text = (most: number, missing: string) => z.string({ error: missing }).trim().min(1, missing).max(most, `Use at most ${most} characters.`)
const optionalText = (most: number) => z.preprocess(emptyIsNull, z.string().trim().max(most, `Use at most ${most} characters.`).nullable())
const optionalId = z.preprocess(emptyIsNull, z.number().int().positive().nullable())
/** The server turns it into a moment, and says so when there is no such date. */
const localTime = z.preprocess(
  emptyIsNull,
  z
    .string()
    .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, 'Enter a date and time.')
    .nullable(),
)

/** Both are in one time zone, so they can be compared as they are. */
const endsAfterStart = ({ starts_at, ends_at }: { starts_at: string | null; ends_at: string | null }) => starts_at === null || ends_at === null || ends_at > starts_at
const endFirst = { path: ['ends_at'], error: 'The course must end after it starts.' }

const place = {
  title: text(200, 'Enter the full name of the course.'),
  code: text(50, 'Enter the short name of the course.'),
  category_id: z.number({ error: 'Choose a category.' }).int().positive('Choose a category.').nullable(),
  is_published: z.boolean(),
  starts_at: localTime,
  ends_at: localTime,
}

/** The settings of a course, new or not. */
export const courseForm = z
  .object({
    ...place,
    id_number: optionalText(100),
    summary: z.preprocess(emptyIsNull, z.string().max(5000, 'Use at most 5000 characters.').nullable()),
    cover: upload.nullable(),
    format: z.enum(['sections', 'weekly', 'single'], { error: 'Choose a format.' }),
    layout: z.enum(['all', 'one'], { error: 'Choose a layout.' }),
    /** The one that a single activity course opens. */
    activity_id: optionalId,
    /** Only a new course gets them. */
    sections: z
      .number({ error: 'Enter a number from 0 to 52.' })
      .int('Enter a number from 0 to 52.')
      .min(0, 'Enter a number from 0 to 52.')
      .max(52, 'Enter a number from 0 to 52.'),
    show_grades: z.boolean(),
    show_dates: z.boolean(),
    show_completion_conditions: z.boolean(),
    max_upload_mb: optionalId,
    completion_enabled: z.boolean(),
    group_mode: z.enum(groupModes, { error: 'Choose a group mode.' }),
    group_mode_forced: z.boolean(),
    default_grouping_id: optionalId,
  })
  .refine(endsAfterStart, endFirst)
export type CourseForm = z.infer<typeof courseForm>

/** What people type to come in. Whether it is needed depends on the course. */
export const joinForm = z.object({ key: z.string().trim().max(100, 'Use at most 100 characters.') })
export const visitForm = z.object({ password: z.string().trim().max(100, 'Use at most 100 characters.') })

// ---- Course completion

const percentText = 'Enter a number from 0 to 100.'
export const completionForm = z
  .object({
    match: z.enum(['all', 'any']),
    activityIds: z.array(z.number().int()).max(5000),
    activityMatch: z.enum(['all', 'any']),
    dateOn: z.boolean(),
    date: localTime,
    gradeOn: z.boolean(),
    grade: z.number({ error: percentText }).min(0, percentText).max(100, percentText).nullable(),
    self: z.boolean(),
  })
  .refine((form) => !form.dateOn || form.date !== null, { path: ['date'], error: 'Enter a date and time.' })
  .refine((form) => !form.gradeOn || form.grade !== null, { path: ['grade'], error: percentText })

export const reportOrders = { name: 'Name', completed: 'Finished most recently' } as const

// ---- Copying and importing

export const copyForm = z.object(place).refine(endsAfterStart, endFirst)
export type CopyForm = z.infer<typeof copyForm>

export const importOptions = {
  activities: 'Include activities and resources',
  names: 'Include section names and descriptions',
  visibility: 'Include which sections are hidden',
  groups: 'Include groups and groupings',
  gradebook: 'Include grade categories and manual grade items',
} as const
export const importForm = z.object({
  sourceId: z.number({ error: 'Choose a course to import from.' }).int().positive(),
  activities: z.boolean(),
  names: z.boolean(),
  visibility: z.boolean(),
  groups: z.boolean(),
  gradebook: z.boolean(),
  sectionIds: z.array(z.number().int()).min(1, 'Choose at least one section.').max(5000),
  activityIds: z.array(z.number().int()).max(5000),
})
export type ImportForm = z.infer<typeof importForm>

/** What an import did. skipped: the titles of activities that could not be copied. */
export type ImportResult = { sections: number; activities: number; skipped: string[] }

/** How far a copy or an import is. */
export type CopyStatus = 'queued' | 'running' | 'complete' | 'failed'

// ---- Resetting

export const resetRoles = ['student', 'assistant'] as const

const resetChoices = z.object({
  starts_at: localTime,
  ends_at: localTime,
  events: z.boolean(),
  /** What other parts of the program offer to delete, by key. */
  parts: z.array(z.string().max(50)).max(50),
  /** Kinds of activities that lose the work of people. */
  types: z.array(z.string().max(50)).max(100),
  roles: z.array(z.enum(resetRoles)),
})
const somethingChosen = [
  (form: z.infer<typeof resetChoices>) => Object.values(form).some((value) => (Array.isArray(value) ? value.length > 0 : Boolean(value))),
  { error: 'Choose something to reset.' },
] as const

/** Before the question whether somebody is sure. */
export const resetForm = resetChoices.refine(...somethingChosen)
export type ResetForm = z.infer<typeof resetForm>
/** confirmation: the short name of the course, typed by hand. */
export const resetRun = z.object({ choices: resetForm, confirmation: z.string().max(100) })
