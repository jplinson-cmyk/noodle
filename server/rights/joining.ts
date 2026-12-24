import { createHmac } from 'node:crypto'
import { type Context, once } from '../core/context.ts'
import { appKey, decrypt } from '../core/secret.ts'
import { type CourseRow, isPast } from './facts.ts'
import { methodSettings } from './guests.ts'

/** Why nobody can join this course by themselves now, and which key opens it. Null means open. */
export async function selfClosedBecause(ctx: Context, course: SelfEnrolCourse): Promise<'off' | 'early' | 'late' | 'full' | null> {
  const { enabled, options } = await selfMethod(ctx, course)
  if (!course.self_enrolment || !enabled || (!courseKey(course) && !options.keyless)) return 'off'
  if (options.opens_at !== null && !isPast(utc(options.opens_at))) return 'early'
  if (options.closes_at !== null && isPast(utc(options.closes_at))) return 'late'
  if (options.max_people > 0) {
    const { taken } = await ctx.db
      .selectFrom('enrolments')
      .select((e) => e.fn.countAll<number>().as('taken'))
      .where('course_id', '=', course.id)
      .where('ended_at', 'is', null)
      .where('method', '=', 'self')
      .executeTakeFirstOrThrow()
    if (Number(taken) >= options.max_people) return 'full'
  }
  return null
}

export type SelfEnrolCourse = Pick<CourseRow, 'id' | 'self_enrolment'> & { enrolment_key: string | null }

export const selfDefaults = {
  /** The teacher chose to let people in without a key. */
  keyless: false,
  group_keys: false,
  duration_days: null as number | null,
  notify: 'no' as 'no' | 'teachers' | 'both',
  notify_days: 1,
  /** UTC text */
  opens_at: null as string | null,
  closes_at: null as string | null,
  max_people: 0,
  welcome: true,
  welcome_text: null as string | null,
}

const utc = (text: string): Date => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text.replace(' ', 'T')}Z`)

const courseKey = (course: SelfEnrolCourse): string | null => (course.enrolment_key ? decrypt(course.enrolment_key) : null)

const selfMethod = (ctx: Context, course: SelfEnrolCourse) =>
  once(ctx, `self enrolment ${course.id}`, async () => {
    const method = await ctx.db.selectFrom('enrolment_methods').select(['enabled', 'settings']).where('course_id', '=', course.id).where('type', '=', 'self').executeTakeFirst()
    const options = { ...selfDefaults, ...(method ? methodSettings(method) : {}) }
    // keyless counts only while the course has no key, wherever that key was made.
    return { enabled: method?.enabled !== false, options: { ...options, keyless: options.keyless && !courseKey(course) } }
  })

export const selfSettings = async (ctx: Context, course: SelfEnrolCourse): Promise<typeof selfDefaults> => (await selfMethod(ctx, course)).options

const same = (a: string, b: string): boolean => sealed(a) === sealed(b)
const sealed = (text: string): string => createHmac('sha256', appKey()).update(text).digest('hex')

/** The key of the course, the key of one of its groups when that is on, or no key at all when the teacher chose that. */
export async function acceptsKey(ctx: Context, course: SelfEnrolCourse, key: string | null): Promise<boolean> {
  const own = courseKey(course)
  return (own ? same(own, key ?? '') : (await selfSettings(ctx, course)).keyless) || (await groupForKey(ctx, course, key)) !== null
}

/** The id of the group whose key this is. */
export async function groupForKey(ctx: Context, course: SelfEnrolCourse, key: string | null): Promise<number | null> {
  if (!key || !(await selfSettings(ctx, course)).group_keys) return null
  const groups = await ctx.db.selectFrom('groups').select(['id', 'enrolment_key']).where('course_id', '=', course.id).where('enrolment_key', 'is not', null).execute()
  return groups.find((group) => same(decrypt(group.enrolment_key ?? ''), key))?.id ?? null
}
