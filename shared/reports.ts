import { z } from 'zod'
import { upload } from './files.ts'

/** The reports of a course and its badges: the words and the forms that server and browser both use. */

/* What the filters send comes from the address of a page or a file, so what makes no sense there counts as nothing. */
const number = z.coerce.number<number | string>().int().min(0).max(999_999_999).default(0).catch(0)
const letter = z
  .string()
  .regex(/^[A-Z]?$/)
  .default('')
  .catch('')

// ---- Logs

export const logActions = { view: 'View', create: 'Create', update: 'Update', delete: 'Delete' }
/** What an event means for learning. */
export const logLevels = { teaching: 'Teaching', participating: 'Participating', other: 'Other' }
/** Without a person an event comes from planned work. */
export const logOrigins = { web: 'Web', cli: 'System' }

/** 0 and '': all of them. */
export const logFilters = z.object({
  group: number,
  person: number,
  /** 2026-02-04, in the time zone of the reader. */
  day: z.string().max(20).default('').catch(''),
  activityId: number,
  action: z.enum(['', 'view', 'create', 'update', 'delete']).default('').catch(''),
  level: z.enum(['', 'teaching', 'participating', 'other']).default('').catch(''),
  origin: z.enum(['', 'web', 'cli']).default('').catch(''),
})
export type LogFilters = z.infer<typeof logFilters>

/** The newest ones count. */
export const maxLogLines = 20_000

// ---- Participation

/** Days. */
export const lookBack = [1, 2, 3, 4, 5, 6, 7, 14, 21, 28, 60, 90, 180]
export const deeds = { views: 'View', posts: 'Post' }

export const participationFilters = z.object({
  group: number,
  activityId: number,
  period: number.refine((days) => days === 0 || lookBack.includes(days)).catch(0),
  role: z.enum(['any', 'student', 'teacher', 'assistant']).default('student').catch('any'),
  action: z.enum(['views', 'posts']).default('views').catch('views'),
})
export type ParticipationFilters = z.infer<typeof participationFilters>

// ---- Activity completion

export const completionFilters = z.object({ group: number, section: number, first: letter, last: letter })
export type CompletionFilters = z.infer<typeof completionFilters>

// ---- Badges

export const badgeStatuses = { draft: 'Not available yet', active: 'Available', inactive: 'Switched off' }
export type BadgeStatus = keyof typeof badgeStatuses
export const badgePictures = ['jpg', 'jpeg', 'png', 'webp']
export const badgePictureMb = 2

const optional = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`).nullish()

export const badgeForm = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(120, 'Use at most 120 characters.'),
  description: z.string().trim().min(1, 'Enter a description.').max(2000, 'Use at most 2000 characters.'),
  /** With commas between them. */
  tags: optional(500),
  image: upload.nullish(),
  /** Somebody gives it by hand. */
  manual: z.boolean(),
  finish_course: z.boolean(),
  activities: z.array(z.number().int()).max(1000),
  needs: z.enum(['all', 'any']),
  message_subject: optional(200),
  message_body: optional(5000),
})
/** A badge is a picture, so a new one needs it. */
export const newBadgeForm = badgeForm.extend({ image: z.string('Choose an image.').max(4000) })
export type BadgeForm = z.infer<typeof badgeForm>
