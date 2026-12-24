import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/browser'
import { z } from 'zod'
import { countries } from './countries.ts'
import { upload } from './files.ts'
import { isTimeZone } from './time.ts'

/** The forms of everything around an account, and the words that server and browser both use. */

const required = 'Fill in this field.'
const text = (max: number) => z.string({ error: required }).trim().max(max, `Use at most ${max} characters.`)
/** Empty becomes null. */
const optional = (max: number) =>
  text(max)
    .nullish()
    .transform((value) => value || null)

export const nameField = text(255).min(1, required)
export const emailField = text(255).toLowerCase().pipe(z.email('This is not an email address.'))
/** What somebody types to show who they are. Never trimmed: a space can belong to it. */
const typedPassword = z.string({ error: required }).min(1, required).max(1000)

/** A new password, typed twice. The rules of the site are checked on the server: see PasswordRules. */
const twice = { password: typedPassword, password_confirmation: z.string().max(1000).default('') }
const same = <Form extends { password: string; password_confirmation: string }>(form: Form): boolean => form.password === form.password_confirmation
const notSame = { path: ['password'], message: 'The two passwords are not the same.' }

/** What a new password has to have. min 0: no rules yet, on a site that is still being tried out. */
export type PasswordRules = { min: number; mixed: boolean; breached: boolean }
/** bcrypt does not read further, so with a longer one somebody who knows only its start would get in. */
export const maxPasswordBytes = 72

/** What is wrong with a new password, or null. Whether it was in a data breach only the server can tell. */
export function passwordProblem(password: string, rules: PasswordRules): string | null {
  if (rules.min === 0) return null
  if (password.length < rules.min) return `Use at least ${rules.min} characters.`
  if (new TextEncoder().encode(password).length > maxPasswordBytes) {
    return `Use a shorter password: at most ${maxPasswordBytes} characters, or fewer with accents and other special letters.`
  }
  if (!rules.mixed) return null
  if (!/\p{Ll}/u.test(password) || !/\p{Lu}/u.test(password)) return 'Use at least one capital and one small letter.'
  if (!/\p{N}/u.test(password)) return 'Use at least one number.'
  return /[\p{Z}\p{S}\p{P}]/u.test(password) ? null : 'Use at least one sign, such as ! or ?'
}

export const logInForm = z.object({ email: text(255).toLowerCase().min(1, required), password: typedPassword, remember: z.boolean().default(false) })

/** One of the two: a code of the app, or a recovery code. */
export const codeForm = z.object({
  code: z.string().max(50).default(''),
  recovery_code: z.string().max(50).default(''),
})

/** What a passkey answered. Its parts are checked on the server, by the package that made the question. */
const signed = <Answer extends { id: string }>() => z.custom<Answer>((value) => typeof (value as Answer | null)?.id === 'string', 'This passkey could not be read.')

export const passkeyForm = z.object({ name: text(100).min(1, required), response: signed<RegistrationResponseJSON>() })
export const passkeyLogInForm = z.object({ response: signed<AuthenticationResponseJSON>(), remember: z.boolean().default(false) })

/** Answers to the extra profile fields: short name => answer. Which ones there are only the server knows. */
export type Answers = Record<string, string | boolean>
const answers = z.record(z.string().max(100), z.union([z.string().max(5000, 'Use at most 5000 characters.'), z.boolean()])).default({})

export const signUpForm = z.object({ name: nameField, email: emailField, ...twice, custom: answers }).refine(same, notSame)

export const forgotPasswordForm = z.object({ email: emailField })
export const resetPasswordForm = z.object({ token: z.string().max(200), email: text(255).toLowerCase(), ...twice }).refine(same, notSame)

/** The parts of the links in the emails, as they stand in the address. */
export const verifyLink = z.object({ id: z.coerce.number().int(), hash: z.string().max(200), expires: z.string().max(20), signature: z.string().max(200) })
export const invitationLink = z.object({ user: z.coerce.number().int(), key: z.string().max(200), expires: z.string().max(20), signature: z.string().max(200) })

export const acceptInvitationForm = invitationLink.extend(twice).refine(same, notSame)

export const confirmPasswordForm = z.object({ password: typedPassword })
export const changePasswordForm = z.object({ current_password: typedPassword, ...twice }).refine(same, notSame)

export const agreeForm = z.object({
  /** Policy id => the version that was on screen. */
  versions: z.record(z.string(), z.number()),
  /** The ids that were ticked. */
  agreed: z.array(z.number()),
})

export const detailsForm = z.object({ custom: answers })

export const requestTypes = { export: 'Copy of data', erase: 'Erase data' } as const
export type RequestType = keyof typeof requestTypes
export const requestStates = {
  pending: 'Waiting for approval',
  processing: 'In progress',
  complete: 'Complete',
  rejected: 'Rejected',
  failed: 'Failed',
  expired: 'Expired',
} as const
export type RequestState = keyof typeof requestStates
export const requestForm = z.object({ type: z.enum(['export', 'erase']), note: optional(1000) })

export const emailVisibilities = {
  hidden: 'Hidden from everyone else',
  course: 'Visible to people in my courses',
  everyone: 'Visible to everyone who can open my profile',
} as const

export const profileForm = z.object({
  name: nameField,
  email: emailField,
  /** Only needed to change the address, because whoever has the address can get a new password. */
  current_password: z.string().max(1000).default(''),
  email_visibility: z.enum(['hidden', 'course', 'everyone']),
  city: optional(120),
  country: optional(2).refine((code) => code === null || code in countries, 'Choose a country from the list.'),
  /** Null: the time zone of the site. */
  timezone: optional(64).refine((zone) => zone === null || isTimeZone(zone), 'Choose a time zone from the list.'),
  description: optional(2000),
  /** A new picture: sent to /api/upload before, best as a square JPG of 512 pixels. */
  picture: upload.nullish(),
  remove_picture: z.boolean().default(false),
  avatar_description: optional(200),
  /** With commas between them. */
  interests: optional(500),
  web_page: optional(255).refine((url) => url === null || /^https?:\/\/[^\s/]+/i.test(url), 'This is not a web address. Start with https://'),
  phone: optional(30).refine((phone) => phone === null || /^[0-9 +()./-]+$/.test(phone), 'Use digits, spaces and + ( ) . / - only.'),
  email_notifications: z.boolean(),
})

/** Words with commas between them: without doubles, 50 characters each. */
export function parseTags(typed: string | null): string[] {
  const tags = (typed ?? '').split(',').map((tag) => tag.replace(/\s+/g, ' ').trim().slice(0, 50).trim())
  return [
    ...new Map(
      tags
        .filter(Boolean)
        .map((tag) => [tag.toLowerCase(), tag] as const)
        .toReversed(),
    ).values(),
  ].toReversed()
}

export const calendarForm = z.object({
  time_format: z.enum(['default', '12', '24']),
  /** 0 is Sunday. */
  first_day: z.enum(['default', '0', '1', '2', '3', '4', '5', '6']),
  max_events: z.coerce.number().int().min(1, 'Enter a number from 1 to 20.').max(20, 'Enter a number from 1 to 20.'),
  lookahead: z.coerce.number().int().min(1, 'Enter a number from 1 to 365.').max(365, 'Enter a number from 1 to 365.'),
  remember: z.boolean(),
})
export type CalendarPreferences = z.infer<typeof calendarForm>
export const calendarDefaults: CalendarPreferences = { time_format: 'default', first_day: 'default', max_events: 10, lookahead: 21, remember: true }

export const fieldTypes = { text: 'Short text', textarea: 'Long text', checkbox: 'Tick box', menu: 'Menu of choices', date: 'Date' } as const
export type FieldType = keyof typeof fieldTypes
export const fieldVisibilities = {
  user: 'The person and site staff',
  everyone: 'Everyone who can open the profile',
  hidden: 'Site staff only',
} as const

/** An extra profile field, as a form shows it. */
export type ProfileField = {
  id: number
  shortname: string
  name: string
  type: FieldType
  options: string[]
  required: boolean
  /** Only site staff can change the answer. */
  locked: boolean
}

export const twoStepRules = {
  optional: 'Nobody has to, everyone may',
  staff: 'Administrators, managers, teachers and assistants have to',
  everyone: 'Everyone has to',
} as const

/** The two letters on a person's round picture: of the first and the last name. */
export function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean)
  const letters = words.length > 1 ? [words[0], words.at(-1)] : words
  return letters.map((word) => [...(word ?? '')][0]?.toUpperCase()).join('')
}
