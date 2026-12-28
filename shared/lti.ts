import { z } from 'zod'
import { isWebAddress } from './resources.ts'

/** The forms of an external tool and of the activity that opens it, and the words that server and browser both use. */

export const versions = { '1.3': 'LTI 1.3', '1.1': 'LTI 1.0 or 1.1 (key and secret)' } as const
export type Version = keyof typeof versions

export const containers = { embed: 'Inside the page', window: 'In a new tab', same: 'In this tab' } as const
export type Container = keyof typeof containers

const text = (max: number) => z.string().trim().max(max, `Use at most ${max} characters.`)

/** What stands on each line, without the empty ones. */
export const linesOf = (text: string): string[] =>
  text
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')

export const notATool = (line: string): string => `"${line.length > 100 ? `${line.slice(0, 100)}...` : line}" is not the web address of a tool.`

/** Only what belongs to the chosen version is checked, because the rest is not on the screen. */
export const toolForm = z
  .object({
    name: text(200).min(1, 'Enter a name.'),
    description: text(1000),
    url: text(2048),
    version: z.enum(['1.3', '1.1']),
    consumer_key: text(200),
    /** Only what is typed now. The saved one never comes back to the browser, and empty keeps it. */
    secret: z.string().max(500, 'Use at most 500 characters.'),
    login_url: text(2048),
    /** One address on each line. */
    redirects: text(10_000),
    /** Only needed for grades. */
    public_key: text(5000),
    custom_params: text(5000),
    container: z.enum(['embed', 'window', 'same']),
    shares_name: z.boolean(),
    shares_email: z.boolean(),
    accepts_grades: z.boolean(),
    is_enabled: z.boolean(),
  })
  .superRefine((tool, ctx) => {
    const wrong = (field: keyof typeof tool, message: string) => ctx.addIssue({ code: 'custom', path: [field], message })
    const address = (field: 'url' | 'login_url', missing: string) => {
      if (tool[field] === '') wrong(field, missing)
      else if (!isWebAddress(tool[field])) wrong(field, 'Enter an address that starts with http:// or https://.')
    }
    address('url', 'Enter the address of the tool.')
    if (tool.version === '1.1') {
      if (tool.consumer_key === '') wrong('consumer_key', 'Enter the key that the tool gives you.')
      return
    }
    address('login_url', 'Enter the login address that the tool gives you.')
    const redirects = linesOf(tool.redirects)
    if (redirects.length === 0) wrong('redirects', 'Enter at least one redirect address.')
    const strange = redirects.find((line) => !isWebAddress(line))
    if (strange !== undefined) wrong('redirects', notATool(strange))
    if (tool.accepts_grades && tool.public_key === '') wrong('public_key', 'Paste the public key of the tool. It checks the grades.')
  })
export type ToolForm = z.infer<typeof toolForm>

const points = (error: string) => z.number({ error }).multipleOf(0.01, 'Use at most two decimals.')

export const ltiSettings = z
  .object({
    /** Null: none is chosen yet. The server says so. */
    lti_tool_id: z.number().int().nullable(),
    /** Empty: the start page of the tool. */
    url: text(2048).refine((url) => url === '' || isWebAddress(url), 'Enter an address that starts with http:// or https://.'),
    custom_params: text(5000),
    container: z.enum(['default', 'embed', 'window', 'same']),
    max_points: points('Enter the maximum grade.').positive('Use more than 0.').max(999_999, 'Use at most 999999.'),
    pass_points: points('Enter a number.').min(0, 'Use 0 or more.').nullable(),
  })
  .refine(({ max_points, pass_points }) => pass_points === null || pass_points <= max_points, {
    path: ['pass_points'],
    message: 'The grade to pass cannot be more than the maximum.',
  })
export type LtiSettings = z.infer<typeof ltiSettings>

export const ltiDefaults: LtiSettings = { lti_tool_id: null, url: '', custom_params: '', container: 'default', max_points: 100, pass_points: null }
