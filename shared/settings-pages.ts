import { z } from 'zod'
import type { Settings } from '../server/core/settings.ts'
import { countries } from './countries.ts'
import { isTimeZone, timeZones } from './time.ts'

/**
 * The settings pages of Site administration. One screen draws all of them, and the server checks what comes back with the
 * same rules: schemaOf(fields).
 */
export type SettingField = {
  /** slots: up to three choices in order. menu: links. image: a picture, saved with siteImages on the server. */
  type: 'text' | 'email' | 'textarea' | 'number' | 'bool' | 'select' | 'colour' | 'datetime' | 'image' | 'slots' | 'menu'
  label: string
  help: string
  schema: z.ZodType
  /** value => label. 'categories': the browser asks for them. */
  options?: Record<string, string> | 'categories'
}
export type SettingsPage = { tab: string; group: string; label: string; order: number; fields: Partial<Record<keyof Settings, SettingField>> }

export const frontItems = { summary: 'Front page summary', courses: 'List of courses', categories: 'List of categories', search: 'Course search' }
const homes = { dashboard: 'Dashboard', courses: 'My courses', site: 'Home' }
const twoStep = { optional: 'Optional', staff: 'Required for administrators, managers, teachers and assistants', everyone: 'Required for everyone' }

/** An empty field of a form means nothing. */
const orNull = <Schema extends z.ZodType>(schema: Schema) => z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? null : value), schema.nullable())
const words = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`)
const whole = (min: number, max: number) => {
  const message = `Give a whole number from ${min} to ${max}.`
  return z.preprocess((value) => (typeof value === 'string' && value.trim() !== '' ? Number(value) : value), z.number(message).int(message).min(min, message).max(max, message))
}

const field = (type: SettingField['type'], label: string, help: string, schema: z.ZodType, options?: SettingField['options']): SettingField => ({
  type,
  label,
  help,
  schema,
  ...(options && { options }),
})
const text = (label: string, help: string, max: number) => field('text', label, help, orNull(words(max)))
const long = (label: string, help: string, max: number) => field('textarea', label, help, orNull(words(max)))
const email = (label: string, help: string) => field('email', label, help, orNull(words(255).pipe(z.email('This is not an email address.'))))
const number = (label: string, help: string, min: number, max: number) => field('number', label, help, whole(min, max))
const bool = (label: string, help: string) => field('bool', label, help, z.boolean())
const choice = <Options extends Record<string, string>>(label: string, help: string, options: Options) =>
  field('select', label, help, z.enum(Object.keys(options) as [string, ...string[]], 'Choose one of the list.'), options)
const slots = (label: string, help: string) =>
  field(
    'slots',
    label,
    help,
    z
      .array(z.enum(['', ...(Object.keys(frontItems) as (keyof typeof frontItems)[])]).nullable())
      .max(3)
      .transform((items) => [...new Set(items.filter((item) => item))]),
    frontItems,
  )
const image = (label: string, help: string) => field('image', label, help, z.never())

const link = z.object({
  label: words(40).min(1, 'Fill in the text.'),
  url: words(500).regex(/^(https?:\/\/[^\s/]|\/(?![/\\]))\S*$/i, 'Use a full web address, or start with / for a page of this site.'),
  new_tab: z.boolean().default(false),
})

/** serverMb: the most that this server takes in one upload. */
export const settingsPages = (serverMb: number): Record<string, SettingsPage> => ({
  site: {
    tab: 'General',
    group: 'Site',
    label: 'Site settings',
    order: 10,
    fields: {
      site_name: field('text', 'Full site name', 'Shown in the top bar, page titles and emails.', words(100).min(1, 'Fill in a name.')),
      site_short_name: text('Short site name', 'Used where there is little room.', 30),
      support_email: email('Help email', 'Shown to people who need help.'),
      max_upload_mb: number('Largest upload (MB)', `Applies to every file. This server allows up to ${serverMb} MB.`, 1, serverMb),
    },
  },
  'front-page': {
    tab: 'General',
    group: 'Site',
    label: 'Front page settings',
    order: 20,
    fields: {
      front_summary: long('Front page summary', 'A welcome text. You can use Markdown.', 20_000),
      front_items_guest: slots('Front page for visitors', 'What people see before they log in, in this order.'),
      front_items_user: slots('Front page when logged in', 'Leave all three empty to show the same as visitors see.'),
      front_category_depth: number('Category levels', 'How many levels of categories the list shows.', 1, 5),
      front_courses_per_page: number('Courses per page', 'More courses go to the next page.', 1, 100),
    },
  },
  location: {
    tab: 'General',
    group: 'Location',
    label: 'Location settings',
    order: 30,
    fields: {
      timezone: field(
        'select',
        'Default time zone',
        'Used for anyone who has not chosen their own.',
        z.string().refine(isTimeZone, 'Choose a time zone.'),
        Object.fromEntries(timeZones().map((zone) => [zone, zone.replaceAll('_', ' ')])),
      ),
      force_timezone: bool('Force the default time zone', 'Everyone uses the site time zone and cannot choose another.'),
      default_country: field(
        'select',
        'Default country',
        'Filled in on new accounts.',
        orNull(z.string().refine((code) => Object.hasOwn(countries, code), 'Choose a country.')),
        countries,
      ),
      default_city: text('Default city', 'Filled in on new accounts.', 100),
    },
  },
  security: {
    tab: 'General',
    group: 'Security',
    label: 'Site security settings',
    order: 40,
    fields: {
      force_login: bool('Ask everyone to log in', 'Visitors go straight to the log in page and never see the front page.'),
      password_min_length: number('Shortest password', 'Number of characters. Longer is safer.', 8, 64),
      password_require_mixed: bool('Ask for mixed characters', 'A new password needs a capital letter, a small letter, a number and a symbol.'),
      password_check_breached: bool('Refuse leaked passwords', 'Checks a new password against a public list of leaked ones. The password itself is never sent.'),
      lockout_attempts: number('Log in tries', 'After this many tries the person has to wait.', 3, 100),
      lockout_minutes: number('Waiting time (minutes)', 'How long the tries are counted.', 1, 1440),
      session_timeout_minutes: number(
        'Log out after (minutes)',
        'Time without any activity before a person is logged out. Whoever ticked "Keep me logged in on this device" stays logged in.',
        5,
        43_200,
      ),
      post_edit_minutes: number('Time to edit forum posts (minutes)', 'How long people can change their own post after sending it.', 0, 43_200),
    },
  },
  'sign-in': {
    tab: 'General',
    group: 'Security',
    label: 'Sign-in and registration',
    order: 50,
    fields: {
      registration_open: bool('People can create their own account', 'When off, only invited people can join.'),
      allowed_email_domains: text('Allowed email domains', 'Separate them with commas, such as school.example. Empty allows all.', 1000),
      denied_email_domains: text('Refused email domains', 'Separate them with commas.', 1000),
      registration_notice: long('Registration notice', 'Shown above the registration form. You can use Markdown.', 5000),
      login_instructions: long('Log in instructions', 'Shown on the log in page. You can use Markdown.', 5000),
      two_factor_policy: choice('Two-step sign-in', 'People who must use it are sent to set it up.', twoStep),
    },
  },
  features: {
    tab: 'General',
    group: 'Features',
    label: 'Advanced features',
    order: 60,
    fields: {
      completion_enabled: bool('Completion tracking', 'Courses can track which activities a person has finished.'),
      linear_navigation: bool('Previous and Next activity', 'Shows a bar at the foot of each activity that leads through the course.'),
      messaging_enabled: bool('Messaging', 'People can send each other messages.'),
      my_courses_enabled: bool('My courses page', 'Shows My courses in the top bar.'),
      students_see_participants: bool('Students see participants', 'Students can open the list of people in their course.'),
      allow_guest_access: bool('Guest access', 'Teachers can open a course to visitors who are not enrolled.'),
      default_email_notifications: bool('Email notifications for new people', 'Each person can change this later.'),
    },
  },
  'course-defaults': {
    tab: 'Courses',
    group: 'Courses',
    label: 'Course default settings',
    order: 30,
    fields: {
      course_default_category: field(
        'select',
        'Category',
        'Where a new course goes unless another is chosen.',
        orNull(z.coerce.number('Choose a category.').int().positive()),
        'categories',
      ),
      course_default_published: bool('Show new courses to students', 'When off, a new course starts as a draft.'),
      course_default_show_grades: bool('Show the gradebook to students', 'The starting choice for a new course.'),
      course_default_completion: bool('Track completion', 'The starting choice for a new course.'),
      course_default_end_after_days: field('number', 'Course length (days)', 'Sets the end date of a new course. Empty means no end date.', orNull(whole(1, 3650))),
    },
  },
  'backup-defaults': {
    tab: 'Courses',
    group: 'Backup',
    label: 'Automatic backups',
    order: 60,
    fields: {
      backup_auto: bool('Back up courses every night', 'Makes a backup of each course that changed.'),
      backup_keep: number('Backups to keep', 'Older automatic backups of the same course are deleted.', 1, 30),
    },
  },
  grades: {
    tab: 'Grades',
    group: 'Grades',
    label: 'Grade settings',
    order: 10,
    fields: {
      grades_decimal_places: number('Decimal places', 'How many decimals grades show.', 0, 5),
      grades_show_percent: bool('Show percentages', 'Shows the percentage next to the grade.'),
      grades_hide_until_release: bool('Hide new grades until released', 'Students see a grade only after the teacher releases it.'),
    },
  },
  theme: {
    tab: 'Appearance',
    group: 'Theme',
    label: 'Theme settings',
    order: 10,
    fields: {
      brand_colour: field(
        'colour',
        'Brand colour',
        'Used for buttons and links. It must be dark enough to read against white.',
        orNull(
          z
            .string()
            .regex(/^#[0-9a-f]{6}$/i, 'Choose a colour.')
            // White text sits on it, so it needs the contrast that WCAG asks for.
            .refine((colour) => !/^#[0-9a-f]{6}$/i.test(colour) || contrast(colour, '#ffffff') >= 4.5, 'This colour is too light to read. Choose a darker one.'),
        ),
      ),
      login_background: image('Log in page picture', 'Shown beside the log in form on wide screens. PNG or JPG, up to 1 MB.'),
      welcome_message: long('Welcome message', 'Shown over the log in page picture.', 500),
      colour_modes: bool('Dark mode', 'People can choose light, dark or the setting of their device.'),
    },
  },
  logos: {
    tab: 'Appearance',
    group: 'Theme',
    label: 'Logos',
    order: 20,
    fields: {
      logo: image('Logo', 'Replaces the site name in the top bar. PNG or JPG, up to 1 MB. About 300 by 100 pixels works well.'),
      logo_compact: image('Compact logo', 'A small square mark for phones. PNG or JPG, up to 1 MB.'),
      favicon: image('Favicon', 'The small picture on the browser tab. PNG or ICO, up to 1 MB.'),
    },
  },
  navigation: {
    tab: 'Appearance',
    group: 'Navigation',
    label: 'Navigation',
    order: 30,
    fields: {
      default_home: choice('Start page', 'Where people arrive after they log in.', homes),
      custom_menu: field(
        'menu',
        'Custom menu',
        'Extra links in the top bar, up to 10. Use a full web address, or start with / for a page of this site.',
        z.array(link).max(10, 'Use at most 10 links.'),
      ),
    },
  },
  email: {
    tab: 'Server',
    group: 'Email',
    label: 'Outgoing email settings',
    order: 10,
    fields: {
      mail_from_name: text('Sender name', 'Empty uses the site name.', 100),
      mail_reply_to: email('Reply address', 'Where replies go. Empty uses the help email.'),
    },
  },
  maintenance: {
    tab: 'Server',
    group: 'Server',
    label: 'Maintenance mode',
    order: 20,
    fields: {
      maintenance_mode: bool('Maintenance mode', 'Only administrators can use the site while this is on.'),
      maintenance_message: long('Message', 'What everyone else sees. You can use Markdown.', 5000),
      // As typed, in the zone of the person: the server makes UTC of it with time.toUtc().
      maintenance_announce_at: field('datetime', 'Announced start', 'Shows a banner before this time, so people can save their work.', orNull(words(20))),
    },
  },
  cleanup: {
    tab: 'Server',
    group: 'Server',
    label: 'Clean-up',
    order: 40,
    fields: { audit_retention_days: number('Keep page views and log ins (days)', '0 keeps them for good. All other log entries are always kept.', 0, 3650) },
  },
  privacy: {
    tab: 'Users',
    group: 'Privacy and policies',
    label: 'Privacy settings',
    order: 90,
    fields: { privacy_contact_email: email('Privacy contact', 'Where questions about personal data go. Empty uses the help email.') },
  },
})

/** The form of a page, or of the fields that a search found. Pictures go their own way. */
export const schemaOf = (fields: SettingsPage['fields']) =>
  z.object(Object.fromEntries(Object.entries(fields).flatMap(([key, { type, schema }]) => (type === 'image' ? [] : [[key, schema]]))))

/** Every word stands somewhere in the text. */
export function matches(text: string, inside: string): boolean {
  const all = text.toLowerCase().split(/\s+/).filter(Boolean)
  return all.length > 0 && all.every((word) => inside.toLowerCase().includes(word))
}

/** The fields whose label, help or name hold every word: page => names. */
export function searchSettings(pages: Record<string, SettingsPage>, text: string): Record<string, string[]> {
  const found = Object.entries(pages).map(([name, { fields }]) => [
    name,
    Object.entries(fields).flatMap(([key, { label, help }]) => (matches(text, `${label} ${help} ${key}`) ? [key] : [])),
  ])
  return Object.fromEntries(found.filter(([, keys]) => keys?.length))
}

/** A stored value in words, for "Default:" and the list of changes. Show a datetime with <Time> instead. */
export function describe(field: Pick<SettingField, 'type' | 'options'> | undefined, value: unknown): string {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) return 'Empty'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (Array.isArray(value)) return value.map((item) => (typeof item === 'object' && item ? String(item.label ?? '') : describe(field, item))).join(', ')
  if (field?.type === 'image') return 'A picture'
  return (typeof field?.options === 'object' && field.options[String(value)]) || String(value)
}

/** How well one colour can be read on the other, from 1 to 21 (WCAG). Both as #rrggbb. */
export function contrast(one: string, other: string): number {
  const light = [one, other].map((colour) => {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
      const share = Number.parseInt(colour.slice(at, at + 2), 16) / 255
      return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
  })
  return Math.max(...light) / Math.min(...light)
}
