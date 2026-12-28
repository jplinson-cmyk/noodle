import { z } from 'zod'
import { groupVisibilities } from './course.ts'
import { upload } from './files.ts'

/** The groups of a course: the forms that server and browser both use. */

/** At once, with "Auto-create groups". */
export const mostGroups = 500
/** Of a group and of a grouping. */
export const longestName = 150
export const longestText = 10_000
export const keyLength = { min: 4, max: 100 }

const id = z.number().int().positive()
const text = (most: number) => z.string().max(most, `Use at most ${most} characters.`)
const line = (most: number) => text(most).trim()
const name = line(longestName).min(1, 'Enter a name.')

export const groupForm = z.object({
  name,
  id_number: line(100),
  description: text(longestText),
  messaging: z.boolean(),
  visibility: z.enum(groupVisibilities),
  enrolment_key: line(keyLength.max).refine((key) => key === '' || key.length >= keyLength.min, `Use at least ${keyLength.min} characters.`),
})
export type GroupForm = z.output<typeof groupForm>
export const newGroup: GroupForm = { name: '', id_number: '', description: '', messaging: false, visibility: 'all', enrolment_key: '' }

export const importForm = z.object({ file: upload.nullable().refine((file) => file !== null, 'Choose a file.') })

export const groupingForm = z.object({ name, id_number: line(100), description: text(longestText) })
export type GroupingForm = z.output<typeof groupingForm>
export const newGrouping: GroupingForm = { name: '', id_number: '', description: '' }

export const groupingGroups = z.object({ groups: z.array(id).max(10_000) })

export const splitLabels = { groups: 'Number of groups', members: 'Members per group' } as const
export const orderLabels = { random: 'Randomly', first_name: 'Alphabetically by first name', last_name: 'Alphabetically by last name' } as const
const number = `Enter a whole number from 1 to ${mostGroups}.`

export const autoCreateForm = z
  .object({
    scheme: line(140).min(1, 'Enter a naming scheme.').regex(/[@#]/, 'Put @ or # in the name, so every group gets its own.'),
    by: z.enum(['groups', 'members']),
    count: z.number({ error: number }).int(number).min(1, number).max(mostGroups, number),
    /** Empty: everyone. */
    role: z.enum(['', 'teacher', 'assistant', 'student']),
    order: z.enum(['random', 'first_name', 'last_name']),
    prevent_small: z.boolean(),
    skip_grouped: z.boolean(),
    grouping: z.union([id, z.literal('new')]).nullable(),
    grouping_name: line(longestName),
    /** False: only show what would be made. */
    create: z.boolean(),
  })
  .refine((form) => form.grouping !== 'new' || form.grouping_name !== '', { path: ['grouping_name'], error: 'Enter a name for the grouping.' })
export type AutoCreateForm = z.output<typeof autoCreateForm>
export const newGroups: AutoCreateForm = {
  scheme: 'Group @',
  by: 'groups',
  count: null as unknown as number,
  role: 'student',
  order: 'random',
  prevent_small: false,
  skip_grouped: false,
  grouping: null,
  grouping_name: '',
  create: false,
}
