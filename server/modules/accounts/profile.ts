import type { z } from 'zod'
import { type CalendarPreferences, calendarDefaults, calendarForm, type emailVisibilities, parseTags, type profileForm } from '../../../shared/accounts.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { inTransaction } from '../../core/context.ts'
import { conflict, found } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { preferences } from '../../core/preferences.ts'
import { settings } from '../../core/settings.ts'
import { addressTaken, checkNewAddress } from './addresses.ts'
import { sendVerifyLink, tellEmailChanged } from './mails.ts'
import { checkCurrentPassword } from './passwords.ts'
import { limitAddressMails } from './sign-up.ts'

/* Edit profile */

export async function profilePage(ctx: PersonContext) {
  const { user } = ctx
  return {
    name: user.name,
    email: user.email,
    verified: user.email_verified_at !== null,
    email_visibility: user.email_visibility as keyof typeof emailVisibilities,
    city: user.city ?? '',
    country: user.country ?? '',
    timezone: user.timezone ?? '',
    description: user.description ?? '',
    picture: user.avatar_file_id === null ? null : files.url({ id: user.avatar_file_id }),
    avatar_description: user.avatar_description ?? '',
    interests: (user.interests ?? []).join(', '),
    web_page: user.web_page ?? '',
    phone: user.phone ?? '',
    email_notifications: user.email_notifications,
    /** Everybody has the time zone of the site, so there is nothing to choose. */
    timezoneForced: await settings.get(ctx, 'force_timezone'),
    siteTimezone: await settings.get(ctx, 'timezone'),
  }
}

export async function saveProfile(ctx: PersonContext, form: z.infer<typeof profileForm>): Promise<{ emailChanged: boolean }> {
  const { user } = ctx
  const emailChanged = form.email !== user.email
  if (emailChanged) {
    // Before the checks, so it also limits guessing the password and which addresses have an account.
    limitAddressMails(ctx)
    await checkCurrentPassword(ctx, form.current_password)
    await checkNewAddress(ctx, form.email, user.id)
  }
  const interests = parseTags(form.interests)
  await inTransaction(ctx, async (ctx) => {
    const picture = await savePicture(ctx, form)
    await ctx.db
      .updateTable('users')
      .set({
        name: form.name,
        email: form.email,
        ...(emailChanged && { email_verified_at: null }),
        email_visibility: form.email_visibility,
        city: form.city,
        country: form.country,
        ...((await settings.get(ctx, 'force_timezone')) ? {} : { timezone: form.timezone }),
        description: form.description,
        avatar_file_id: picture,
        avatar_description: picture === null ? null : form.avatar_description,
        interests: interests.length > 0 ? JSON.stringify(interests) : null,
        web_page: form.web_page,
        phone: form.phone,
        email_notifications: form.email_notifications,
        updated_at: new Date(),
      })
      .where('id', '=', user.id)
      .execute()
      .catch((error: { code?: string }) => (error.code === '23505' ? addressTaken() : Promise.reject(error)))
    if (!emailChanged) return
    // A reset link sent to the old address must stop working.
    await ctx.db.deleteFrom('password_reset_tokens').where('email', '=', user.email).execute()
    await tellEmailChanged(ctx, user.email)
    await sendVerifyLink(ctx, user.id)
  })
  return { emailChanged }
}

/** Gives the id of the picture they have from now on. */
async function savePicture(ctx: PersonContext, { picture, remove_picture }: Pick<z.infer<typeof profileForm>, 'picture' | 'remove_picture'>): Promise<number | null> {
  const { id, avatar_file_id: before } = ctx.user
  if (!picture && !remove_picture) return before
  const added = picture
    ? await files.store(ctx, { to: ['user', id], collection: 'avatar', upload: picture, only: ['jpg', 'jpeg', 'png', 'webp'], maxKb: 1024, field: 'picture' })
    : null
  // The row of the person lets go of it first.
  await ctx.db
    .updateTable('users')
    .set({ avatar_file_id: added?.id ?? null })
    .where('id', '=', id)
    .execute()
  if (before !== null) await files.remove(ctx, ...(await files.of(ctx, 'user', id, 'avatar')).filter((file) => file.id !== added?.id))
  return added?.id ?? null
}

/* Calendar */

export async function calendarPreferences(ctx: Context, userId: number): Promise<CalendarPreferences> {
  const chosen = await Promise.all(
    Object.entries(calendarDefaults).map(async ([name, otherwise]) => [name, await preferences.get(ctx, userId, `calendar.${name}`, otherwise)] as const),
  )
  // What was stored before may be out of range by now.
  const read = calendarForm.safeParse(Object.fromEntries(chosen))
  return read.success ? read.data : calendarDefaults
}

export const saveCalendarPreferences = (ctx: PersonContext, chosen: CalendarPreferences): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    for (const [name, value] of Object.entries(chosen)) await preferences.set(ctx, ctx.user.id, `calendar.${name}`, value)
  })

/* Browsers where they are logged in */

const browsers = { 'Edg/': 'Edge', 'OPR/': 'Opera', 'Firefox/': 'Firefox', 'Chrome/': 'Chrome', 'Safari/': 'Safari' }
const systems = { Windows: 'Windows', Android: 'Android', iPhone: 'iPhone', iPad: 'iPad', 'Mac OS': 'macOS', Linux: 'Linux' }

/** "Chrome, Windows". */
export function browserLabel(agent: string | null): string {
  const find = (names: Record<string, string>) => Object.entries(names).find(([mark]) => agent?.includes(mark))?.[1]
  return [find(browsers), find(systems)].filter(Boolean).join(', ') || 'Unknown browser'
}

export async function browserSessions(ctx: PersonContext) {
  const rows = await ctx.db
    .selectFrom('sessions')
    .select(['id', 'ip_address', 'user_agent', 'last_activity'])
    .where('user_id', '=', ctx.user.id)
    .orderBy('last_activity', 'desc')
    .execute()
  return rows.map((row) => ({
    // Already a hash of what is in the cookie, so nobody can log in with it.
    id: row.id,
    label: browserLabel(row.user_agent),
    ip: row.ip_address,
    seenAt: new Date(row.last_activity * 1000),
    current: row.id === ctx.session.id,
  }))
}

export async function logOutBrowser(ctx: PersonContext, id: string): Promise<void> {
  if (id === ctx.session.id) conflict('Use "Log out" in the menu to log out here.')
  found(await ctx.db.deleteFrom('sessions').where('id', '=', id).where('user_id', '=', ctx.user.id).returning('id').executeTakeFirst())
}
