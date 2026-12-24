import { createHmac } from 'node:crypto'
import { type Context, once } from '../core/context.ts'
import { appKey, decrypt } from '../core/secret.ts'
import { keep } from '../core/session.ts'
import { settings } from '../core/settings.ts'
import { type CourseRow, hasStarted, type Row } from './facts.ts'
import { roleIn, switchedRole } from './roles.ts'

/** Guests are signed-in people who read a course without being in it. They never post, hand in or appear in a list. */
type GuestCourse = Pick<CourseRow, 'id' | 'deleted_at' | 'is_published' | 'starts_at'>

/** Course id to the password of guest access, or null when there is none. Only courses that let guests in. */
const guestPasswords = (ctx: Context): Promise<Map<number, string | null>> =>
  once(ctx, 'guest access', async () => {
    const rows = await ctx.db.selectFrom('enrolment_methods').select(['course_id', 'settings']).where('type', '=', 'guest').where('enabled', '=', true).execute()
    return new Map(rows.map((row) => [row.course_id, methodSettings(row).password ?? null]))
  })

/** The settings of an enrolment method hold keys and passwords, so they are encrypted. */
export const methodSettings = (method: Pick<Row<'enrolment_methods', 'settings'>, 'settings'>): Record<string, any> =>
  method.settings === null ? {} : (JSON.parse(decrypt(method.settings)) ?? {})

/** Whether the course lets guests in at all. */
export const welcomesGuests = async (ctx: Context, course: GuestCourse): Promise<boolean> =>
  (await settings.get(ctx, 'allow_guest_access')) && course.is_published && hasStarted(course) && (await guestPasswords(ctx)).has(course.id)

export const guestPassword = async (ctx: Context, course: GuestCourse): Promise<string | null> => (await guestPasswords(ctx)).get(course.id) ?? null

/** Whether this person may read the course as a guest now. True too while a teacher tries out the guest role. */
export async function readsAsGuest(ctx: Context, course: GuestCourse): Promise<boolean> {
  if ((await switchedRole(ctx, course)) === 'guest') return true
  if (ctx.user === null || (await roleIn(ctx, course)) !== null || !(await welcomesGuests(ctx, course))) return false
  const password = await guestPassword(ctx, course)
  return password === null || (ctx.session?.user_id === ctx.user.id && ctx.session.data.guest_access?.[course.id] === stamp(course.id, password))
}

/** After the right guest password: this session may read the course. */
export async function unlockForGuest(ctx: Context, course: GuestCourse): Promise<void> {
  const password = (await guestPassword(ctx, course)) ?? ''
  await keep(ctx, { guest_access: { ...ctx.session?.data.guest_access, [course.id]: stamp(course.id, password) } })
}

/** Changes with the password, so a new password asks everyone again. */
const stamp = (courseId: number, password: string): string => createHmac('sha256', appKey()).update(`${courseId}|${password}`).digest('hex')
