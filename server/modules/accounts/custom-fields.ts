import type { Selectable } from 'kysely'
import type { Answers, FieldType, ProfileField } from '../../../shared/accounts.ts'
import { showDay } from '../../../shared/time.ts'
import { type Context, once, type PersonContext } from '../../core/context.ts'
import type { DB } from '../../db/client.ts'
import { isAdmin, managesSite } from '../../rights/roles.ts'

/** The extra profile fields of this site and people's answers. Forms keep the answers under the short names. */

export type Field = Omit<Selectable<DB['profile_fields']>, 'options' | 'type'> & { options: string[]; type: FieldType }

/** Every field, for site staff. */
export const allFields = (ctx: Context): Promise<Field[]> =>
  once(ctx, 'profile fields', async () => {
    const rows = await ctx.db.selectFrom('profile_fields').selectAll().orderBy('position').orderBy('id').execute()
    return rows.map((row) => ({ ...row, type: row.type as FieldType, options: (row.options as string[] | null) ?? [] }))
  })

/** What people see in their own settings; the locked ones only to read. */
export const ownFields = async (ctx: Context): Promise<Field[]> => (await allFields(ctx)).filter((field) => field.visibility !== 'hidden')
export const signUpFields = async (ctx: Context): Promise<Field[]> => (await ownFields(ctx)).filter((field) => field.on_signup)
/** What this person may change on an account that exists: an administrator everything, others what their settings offer. */
export const editableFields = async (ctx: Context): Promise<Field[]> => (isAdmin(ctx.user) ? allFields(ctx) : (await ownFields(ctx)).filter((field) => !field.locked))

/** For the browser, without the settings that only an administrator needs. */
export const viewField = ({ id, shortname, name, type, options, required, locked }: Field): ProfileField => ({ id, shortname, name, type, options, required, locked })

/** Short name => answer. */
async function answersOf(ctx: Context, userId: number): Promise<Record<string, string>> {
  const rows = await ctx.db
    .selectFrom('profile_values')
    .innerJoin('profile_fields', 'profile_fields.id', 'profile_values.profile_field_id')
    .select(['profile_fields.shortname', 'profile_values.value'])
    .where('profile_values.user_id', '=', userId)
    .execute()
  return Object.fromEntries(rows.map((row) => [row.shortname, row.value]))
}

/** Ready for a form: every field has a key, tick boxes are true or false. The default stands where there is no answer. Null: somebody new. */
export async function answersForForm(ctx: Context, userId: number | null, fields: Field[]): Promise<Answers> {
  const answers = userId === null ? {} : await answersOf(ctx, userId)
  return Object.fromEntries(
    fields.map(({ shortname, type, default_value }) => {
      const answer = answers[shortname] ?? default_value ?? ''
      return [shortname, type === 'checkbox' ? answer === '1' : answer]
    }),
  )
}

/** What the person who asks may read on somebody's profile. Fields without an answer are left out. */
export async function shownFields(ctx: PersonContext, personId: number): Promise<{ label: string; value: string }[]> {
  const answers = await answersOf(ctx, personId)
  return (await allFields(ctx))
    .filter(({ visibility }) => visibility === 'everyone' || managesSite(ctx.user) || (visibility === 'user' && ctx.user.id === personId))
    .flatMap(({ shortname, name, type }) => {
      const value = answers[shortname]
      if (!value) return []
      return [{ label: name, value: type === 'checkbox' ? 'Yes' : type === 'date' ? showDay(value, 'UTC') : value }]
    })
}

/**
 * What is wrong with these answers, under the names 'custom.{short name}', for fieldErrors(). strict: required fields
 * have to be filled in; site staff may leave them for the person. userId: whose answers they are, or null for somebody new.
 */
export async function answerProblems(
  ctx: Context,
  fields: Field[],
  answers: Answers,
  { strict, userId }: { strict: boolean; userId: number | null },
): Promise<Record<string, string>> {
  const problems: Record<string, string> = {}
  for (const field of fields) {
    const problem = await problemOf(ctx, field, answers[field.shortname], strict, userId)
    if (problem) problems[`custom.${field.shortname}`] = problem
  }
  return problems
}

async function problemOf(ctx: Context, field: Field, given: string | boolean | undefined, strict: boolean, userId: number | null): Promise<string | null> {
  const answer = stored(field, given)
  if (answer === '') return strict && field.required ? (field.type === 'checkbox' ? 'Tick this box.' : 'Fill in this field.') : null
  if (field.type === 'menu' && !field.options.includes(answer)) return 'Choose one from the list.'
  if (field.type === 'date' && !isDay(answer)) return 'This is not a date.'
  if (field.type === 'text' && answer.length > 255) return 'Use at most 255 characters.'
  if (!field.unique_values) return null
  // shortcut: two people who save the same answer in the same moment both get it, add a database index if that ever matters
  const used = await ctx.db
    .selectFrom('profile_values')
    .select('id')
    .where('profile_field_id', '=', field.id)
    .where('value', '=', answer)
    .$if(userId !== null, (query) => query.where('user_id', '!=', userId))
    .limit(1)
    .executeTakeFirst()
  return used ? 'Somebody else already has this answer.' : null
}

const isDay = (text: string): boolean => /^\d{4}-\d\d-\d\d$/.test(text) && new Date(`${text}T00:00:00Z`).toJSON()?.slice(0, 10) === text

function stored(field: Field, given: string | boolean | undefined): string {
  if (field.type === 'checkbox') return given === true || given === '1' ? '1' : ''
  return typeof given === 'string' ? given.trim() : ''
}

/** Saves only the given fields, and of those only what the form had. Ask answerProblems() first. */
export async function saveAnswers(ctx: Context, userId: number, fields: Field[], answers: Answers): Promise<void> {
  for (const field of fields) {
    if (!(field.shortname in answers)) continue
    const value = stored(field, answers[field.shortname])
    if (value === '') {
      await ctx.db.deleteFrom('profile_values').where('profile_field_id', '=', field.id).where('user_id', '=', userId).execute()
    } else {
      await ctx.db
        .insertInto('profile_values')
        .values({ profile_field_id: field.id, user_id: userId, value })
        .onConflict((same) => same.columns(['profile_field_id', 'user_id']).doUpdateSet({ value, updated_at: new Date() }))
        .execute()
    }
  }
}
