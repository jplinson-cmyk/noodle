import { z } from 'zod'
import { uploads } from './files.ts'

/** What server and browser both know about forums. */

export const forumKinds = {
  single: 'A single simple discussion',
  eachuser: 'Each person posts one discussion',
  qanda: 'Q and A forum',
  blog: 'Standard forum displayed in a blog-like format',
  general: 'Standard forum for general use',
} as const
export type ForumKind = keyof typeof forumKinds

export const subscriptionModes = {
  optional: 'Optional subscription',
  forced: 'Forced subscription',
  auto: 'Auto subscription',
  disabled: 'Subscription disabled',
} as const
export type SubscriptionMode = keyof typeof subscriptionModes

export const trackingModes = { optional: 'Optional', off: 'Off' } as const
export const raters = { none: 'No ratings', staff: 'Teachers and assistants', all: 'Everyone in the course' } as const
export const aggregates = {
  average: 'Average of ratings',
  count: 'Count of ratings',
  maximum: 'Maximum rating',
  minimum: 'Minimum rating',
  sum: 'Sum of ratings',
} as const
export type Aggregate = keyof typeof aggregates
export const gradeTypes = { none: 'None', value: 'Points', scale: 'Scale' } as const

export const displayModes = {
  'flat-oldest': 'Display replies flat, with oldest first',
  'flat-newest': 'Display replies flat, with newest first',
  threaded: 'Display replies in threaded form',
  nested: 'Display replies in nested form',
} as const
export type DisplayMode = keyof typeof displayModes

export const digests = {
  none: 'No digest (one email for each post)',
  full: 'Complete (daily email with full posts)',
  subjects: 'Subjects (daily email with subjects only)',
} as const

/** In KB. */
const attachmentSizes = [10, 50, 100, 500, 1024, 2048, 5120, 10240]
const lockDays = [1, 7, 14, 30, 60, 90, 365]
const kbLabel = (kb: number) => (kb < 1024 ? `${kb} KB` : `${kb / 1024} MB`)
export const daysLabel = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`
export const attachmentSizeLabels: Record<string, string> = Object.fromEntries(attachmentSizes.map((kb) => [kb, kbLabel(kb)]))
export const lockDayLabels: Record<string, string> = Object.fromEntries(lockDays.map((days) => [days, daysLabel(days)]))
export const blockDayLabels: Record<string, string> = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((days) => [days, daysLabel(days)]))

const keysOf = <Labels extends object>(labels: Labels) => Object.keys(labels) as [keyof Labels & string, ...(keyof Labels & string)[]]
const oneOf = <Labels extends object>(labels: Labels) => z.enum(keysOf(labels), { error: 'Choose one from the list.' })

// ---- The settings of a forum

/** An empty field is no number, and not a 0 either. */
const emptyIsNull = (value: unknown) => (value === '' || value === undefined ? null : value)
const number = z.coerce.number({ error: 'Enter a number.' })
const whole = (min: number, max: number) => {
  const text = `Enter a whole number from ${min} to ${max}.`
  return z.preprocess((value) => emptyIsNull(value) ?? Number.NaN, z.coerce.number({ error: text }).int(text).min(min, text).max(max, text))
}
const among = (values: number[]) => number.refine((value) => values.includes(value), 'Choose one from the list.')
const optional = <Schema extends z.ZodType>(schema: Schema) => z.preprocess(emptyIsNull, schema.nullable()).optional()
/** What <input type="datetime-local"> gives. The server turns it into a moment, and says so when there is no such date. */
const localTime = optional(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Enter a date and time.'))

export const forumSettings = z
  .object({
    students_can_start: z.boolean(),
    type: oneOf(forumKinds),
    max_attachment_kb: among(attachmentSizes),
    max_attachments: whole(0, 100),
    show_word_count: z.boolean(),
    subscription_mode: oneOf(subscriptionModes),
    read_tracking: oneOf(trackingModes),
    block_period_days: whole(0, 7),
    block_threshold: whole(0, 1000),
    warn_threshold: whole(0, 1000),
    lock_after_days: optional(among(lockDays)),
    rating_roles: oneOf(raters),
    rating_aggregate: oneOf(aggregates),
    rating_max: whole(1, 100),
    rating_from: localTime,
    rating_to: localTime,
    grade_type: oneOf(gradeTypes),
    grade_max: optional(whole(1, 1000)),
    scale_id: optional(number.int().positive()),
    pass_points: optional(number.min(0, 'Enter 0 or more.').refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, 'Use at most 2 decimal places.')),
    completion_discussions: whole(0, 1000),
    completion_replies: whole(0, 1000),
    completion_posts: whole(0, 1000),
  })
  .superRefine((forum, check) => {
    const refuse = (field: string, message: string) => check.addIssue({ code: 'custom', path: [field], message })
    if (forum.block_threshold > 0 && forum.warn_threshold >= forum.block_threshold) refuse('warn_threshold', 'The warning must come before the limit.')
    if (forum.rating_from && forum.rating_to && forum.rating_to <= forum.rating_from) refuse('rating_to', 'Rating must end after it starts.')
    if (forum.grade_type !== 'none' && forum.rating_roles !== 'none') refuse('grade_type', 'A forum has one mark. Use ratings or whole forum grading, not both.')
    if (forum.grade_type === 'value' && forum.grade_max === null) refuse('grade_max', 'Enter the maximum grade.')
    if (forum.grade_type === 'scale' && forum.scale_id === null) refuse('scale_id', 'Choose a scale.')
  })
export type ForumSettings = z.output<typeof forumSettings>

export const newForum: ForumSettings = {
  students_can_start: true,
  type: 'general',
  max_attachment_kb: 10240,
  max_attachments: 9,
  show_word_count: false,
  subscription_mode: 'optional',
  read_tracking: 'optional',
  block_period_days: 0,
  block_threshold: 0,
  warn_threshold: 0,
  lock_after_days: null,
  rating_roles: 'none',
  rating_aggregate: 'average',
  rating_max: 100,
  rating_from: null,
  rating_to: null,
  grade_type: 'none',
  grade_max: null,
  scale_id: null,
  pass_points: null,
  completion_discussions: 0,
  completion_replies: 0,
  completion_posts: 0,
}

// ---- What people write

const tooLong = (max: number) => `Use at most ${max} characters.`
const subject = (max: number) => z.string().trim().min(1, 'Enter a subject.').max(max, tooLong(max))
/** Not trimmed: spaces at the start of a line mean something in Markdown. */
const message = z
  .string()
  .max(20_000, tooLong(20_000))
  .refine((text) => text.trim() !== '', 'Write a message.')
const id = z.number().int().positive()
/** The forum says how many it takes; no forum takes more than 100. */
const attached = uploads(100).default([])

export const discussionFields = z
  .object({
    title: subject(200),
    body: message,
    uploads: attached,
    group_id: optional(z.coerce.number().int().positive()),
    subscribe: z.boolean().default(true),
    // Only staff can use these. The server drops them for everybody else.
    is_pinned: z.boolean().default(false),
    mail_now: z.boolean().default(false),
    display_from: localTime,
    display_until: localTime,
  })
  .refine((given) => !given.display_from || !given.display_until || given.display_until > given.display_from, {
    path: ['display_until'],
    error: 'The end must come after the start.',
  })
export const newDiscussion = discussionFields.and(z.object({ activityId: id }))

export const replyFields = z.object({
  /** Left out in the short form, and then the post is called "Re: ...". */
  subject: subject(255).optional(),
  body: message,
  uploads: attached,
  /** Left out: what the person chose in the forum preferences. */
  subscribe: z.boolean().optional(),
  privately: z.boolean().default(false),
  mail_now: z.boolean().default(false),
})
/** postId: the post it answers, or else the first one. */
export const newReply = replyFields.extend({ discussionId: id, postId: id.nullish() })

export const postFields = z.object({ subject: subject(255), body: message, uploads: attached })
export const changedPost = postFields.extend({ discussionId: id, postId: id })

export const markFields = z.object({
  points: optional(z.coerce.number({ error: 'Enter a number.' }).min(0, 'Enter 0 or more.')),
  feedback: z.string().max(5000, tooLong(5000)).default(''),
})

export const forumPreferences = z.object({ digest: oneOf(digests), subscribe: z.boolean(), track: z.boolean() })
export type ForumPreferences = z.infer<typeof forumPreferences>

/** Where a post is on the site. */
export const postUrl = (post: { id: number; discussion_id: number }): string => `/discussions/${post.discussion_id}?post=${post.id}#post-${post.id}`

export const countWords = (count: number, one: string, more = `${one}s`): string => `${count} ${count === 1 ? one : more}`

export const attachmentLimit = (most: number): string =>
  most === 0 ? 'Files cannot be attached here.' : most === 1 ? 'A post can have one file.' : `A post can have up to ${most} files.`
