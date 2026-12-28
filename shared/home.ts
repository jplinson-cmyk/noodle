import { z } from 'zod'
import { upload } from './files.ts'

/** The Dashboard, the calendar and private files: their forms, and the words that server and browser both use. */

const keysOf = <Labels extends object>(labels: Labels) => Object.keys(labels) as [keyof Labels & string, ...(keyof Labels & string)[]]
const choice = <Labels extends object>(labels: Labels) => z.enum(keysOf(labels), { error: 'Choose one from the list.' })
const required = 'Fill in this field.'
const text = (max: number) => z.string({ error: required }).trim().max(max, `Use at most ${max} characters.`)
const whole = (min: number, max: number) => {
  const error = `Enter a number from ${min} to ${max}.`
  return z.number({ error }).int(error).min(min, error).max(max, error)
}
const id = z.number().int().min(1)

/* The Dashboard */

export const textBlock = z.object({ title: text(100), body: z.string().max(10_000, 'Use at most 10000 characters.') })
export type TextBlock = z.infer<typeof textBlock>

export const courseFilters = {
  all: 'All (except removed from view)',
  inprogress: 'In progress',
  future: 'Future',
  past: 'Past',
  starred: 'Starred',
  hidden: 'Removed from view',
} as const
export const courseSorts = { title: 'Sort by course name', accessed: 'Sort by last accessed' } as const
export const courseLayouts = { card: 'Card', list: 'List', summary: 'Summary' } as const
export const courseSizes = { '12': '12', '24': '24', all: 'All' } as const
/** What somebody chose last in the course overview. */
export const courseChoices = z.object({ filter: choice(courseFilters), sort: choice(courseSorts), layout: choice(courseLayouts), size: choice(courseSizes) })
export type CourseChoices = z.infer<typeof courseChoices>

export const timelineFilters = {
  all: 'All',
  overdue: 'Overdue',
  week: 'Next 7 days',
  month: 'Next 30 days',
  quarter: 'Next 3 months',
  half: 'Next 6 months',
} as const
export const timelineSorts = { dates: 'Sort by dates', courses: 'Sort by courses' } as const
export const timelineChoices = z.object({ filter: choice(timelineFilters), sort: choice(timelineSorts) })
export type TimelineChoices = z.infer<typeof timelineChoices>

/* The calendar */

export const calendarViews = { month: 'Month', week: 'Week', day: 'Day', upcoming: 'Upcoming events' } as const
export type CalendarView = keyof typeof calendarViews

export const eventKinds = { user: 'User', group: 'Group', course: 'Course', site: 'Site' } as const
export type EventKind = keyof typeof eventKinds

const moment = z
  .string({ error: 'Choose a date and a time.' })
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, 'Choose a date and a time.')
  .refine((at) => at >= '2000' && at < '2100', 'Choose a date from 2000 to 2099.')

/** What stands in a part of the form that is not open is not checked. */
export const eventForm = z
  .object({
    title: text(200).min(1, required),
    starts_at: moment,
    type: choice(eventKinds),
    course_id: id.nullable(),
    group_id: id.nullable(),
    description: z.string().max(5000, 'Use at most 5000 characters.'),
    location: text(200),
    duration: z.enum(['none', 'until', 'minutes']),
    ends_at: z.string().nullable(),
    minutes: z.number().nullable(),
    repeat: z.boolean(),
    weeks: z.number().nullable(),
    /** For a repeated event: also change the others. */
    whole_series: z.boolean(),
  })
  .superRefine((event, check) => {
    const wrong = (path: string, message: string) => check.addIssue({ code: 'custom', path: [path], message })
    const problem = (schema: z.ZodType, value: unknown) => schema.safeParse(value).error?.issues[0]?.message
    if (event.type === 'course' && event.course_id === null) wrong('course_id', 'Choose a course.')
    if (event.type === 'group' && event.group_id === null) wrong('group_id', 'Choose a group.')
    if (event.duration === 'until') {
      const ends = problem(moment, event.ends_at ?? undefined)
      if (ends) wrong('ends_at', ends)
      else if ((event.ends_at ?? '') <= event.starts_at) wrong('ends_at', 'The event must end after it starts.')
    }
    const minutes = event.duration === 'minutes' && problem(whole(1, 10_080), event.minutes)
    if (minutes) wrong('minutes', minutes)
    const weeks = event.repeat && problem(whole(2, 52), event.weeks)
    if (weeks) wrong('weeks', weeks)
  })
export type EventForm = z.infer<typeof eventForm>

export const exportEvents = { all: 'All events', courses: 'Events from my courses', groups: 'Events from my groups', user: 'My personal events' } as const
export const exportPeriods = { week: 'This week', month: 'This month', recent: 'Recent and next 60 days', custom: 'Custom range' } as const
/** In a form and in the address of a feed, where the days are text. */
export const exportForm = z.object({
  events: choice(exportEvents),
  period: choice(exportPeriods),
  back: z.coerce.number().pipe(whole(0, 365)).default(30),
  ahead: z.coerce.number().pipe(whole(0, 365)).default(60),
})
export type ExportForm = z.infer<typeof exportForm>

/** The words behind an address of the calendar: "events=all&period=recent". */
export const exportQuery = ({ events, period, back, ahead }: ExportForm): string =>
  new URLSearchParams({ events, period, ...(period === 'custom' ? { back: String(back), ahead: String(ahead) } : {}) }).toString()

/** The minutes between two updates of an imported calendar. */
export const syncLabels = { 0: 'Never', 60: 'Every hour', 1440: 'Every day', 10080: 'Every week' } as const

export const importForm = z
  .object({
    name: text(200).min(1, required),
    from: z.enum(['url', 'file']),
    source: text(2048),
    file: upload.nullable(),
    interval: z.enum(['0', '60', '1440', '10080']),
    type: choice({ user: '', course: '', site: '' }),
    course_id: id.nullable(),
  })
  .superRefine((form, check) => {
    const wrong = (path: string, message: string) => check.addIssue({ code: 'custom', path: [path], message })
    if (form.from === 'url' && !/^(https?|webcals?):\/\//i.test(form.source)) wrong('source', form.source ? 'Use a web address that starts with https://' : required)
    if (form.from === 'file' && form.file === null) wrong('file', 'Choose a file.')
    if (form.type === 'course' && form.course_id === null) wrong('course_id', 'Choose a course.')
  })
export type ImportForm = z.infer<typeof importForm>

/* Private files */

export const fileViews = ['icons', 'table', 'tree'] as const
export type FileView = (typeof fileViews)[number]
export const maxPrivateFiles = 20
export const privateQuotaMb = 100

/** Slashes would make folders inside the ZIP file, and dots alone would point outside it. */
export const itemName = z.object({
  name: text(100)
    .min(1, required)
    .regex(/^[^/\\\x00-\x1f]+$/, 'A name cannot have slashes.')
    .refine((name) => !/^\.+$/.test(name), 'Use at least one letter or number.'),
})
