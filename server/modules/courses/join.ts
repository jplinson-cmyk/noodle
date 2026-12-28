import { createHash, timingSafeEqual } from 'node:crypto'
import type { Course } from '../../core/activities.ts'
import { inTransaction, type PersonContext } from '../../core/context.ts'
import { fieldErrors, missing } from '../../core/errors.ts'
import { addMembers } from '../../core/groups.ts'
import { forget, hit, waitFor } from '../../core/limits.ts'
import { time } from '../../core/time.ts'
import { guests, isCurrent, isYes, joining, course as rights, roleIn } from '../../rights/index.ts'
import { enrol, tellAdded } from '../people/enrolments.ts'

/** The ways into a course for somebody who is not in it. Callers ask course.seeInCatalogue first. */

const day = 86_400_000

/** A course that has not started yet has only its card to show. */
const inside = async (ctx: PersonContext, course: Course): Promise<string> => (isYes(await rights.view(ctx, course)) ? `/courses/${course.id}` : '/courses')

export async function readJoin(ctx: PersonContext, course: Course) {
  if ((await roleIn(ctx, course)) !== null) return { enter: await inside(ctx, course) }

  const [closed, self, names, welcomes] = await Promise.all([
    joining.selfClosedBecause(ctx, course),
    joining.selfSettings(ctx, course),
    ctx.db.selectFrom('enrolment_methods').select(['type', 'name']).where('course_id', '=', course.id).where('type', 'in', ['self', 'guest']).execute(),
    guests.welcomesGuests(ctx, course),
  ])
  const nameOf = (type: string) => names.find((method) => method.type === type)?.name || null
  const closedToMe = await whyNot(ctx, course.id)
  return {
    enter: null,
    title: course.title,
    summary: course.summary,
    closedToMe,
    self:
      course.self_enrolment && !closedToMe
        ? {
            name: nameOf('self') ?? 'Self enrolment (Student)',
            // 'off' is no reason to tell: the course lost its key, and the form gives the usual message.
            closed: closed === 'off' ? null : closed,
            opensAt: closed === 'early' && self.opens_at ? utc(self.opens_at) : null,
            needsKey: !self.keyless,
            takesKey: !self.keyless || self.group_keys,
          }
        : null,
    guests: welcomes ? { name: nameOf('guest') ?? 'Guest access', needsPassword: (await guests.guestPassword(ctx, course)) !== null } : null,
  }
}

/** Noodle 1 wrote these times without a zone. */
const utc = (text: string): Date => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text.replace(' ', 'T')}Z`)

/** Somebody still listed in the course, but without access now, cannot join again: a teacher decides. */
async function whyNot(ctx: PersonContext, courseId: number): Promise<string | null> {
  const enrolment = await ctx.db
    .selectFrom('enrolments')
    .select(['status', 'method_enabled', 'starts_at', 'ends_at', 'ended_at'])
    .where('course_id', '=', courseId)
    .where('user_id', '=', ctx.user.id)
    .where('ended_at', 'is', null)
    .executeTakeFirst()
  if (!enrolment || isCurrent(enrolment)) return null
  const now = new Date()
  if (enrolment.status === 'suspended') return 'Your enrolment in this course is suspended.'
  if (enrolment.starts_at && enrolment.starts_at > now) return `Your enrolment in this course starts on ${await time.show(ctx, enrolment.starts_at)}.`
  if (enrolment.ends_at && enrolment.ends_at <= now) return `Your enrolment in this course ended on ${await time.show(ctx, enrolment.ends_at)}.`
  return 'Your enrolment in this course is not active now.'
}

/** Five wrong tries in a minute. Counted for the person, not for the course, so trying many courses gives no more guesses. */
const triesOf = (ctx: PersonContext): string => `join|${ctx.user.id}`
function limitTries(ctx: PersonContext, field: string): void {
  if (waitFor(triesOf(ctx), 5) > 0) fieldErrors({ [field]: 'Too many tries. Wait a minute, then try again.' })
}

/** Gives the page to go on to. */
export async function join(ctx: PersonContext, course: Course, typed: string): Promise<{ enter: string; joined: boolean }> {
  if ((await roleIn(ctx, course)) !== null) return { enter: await inside(ctx, course), joined: false }
  const self = await joining.selfSettings(ctx, course)
  if (typed === '' && !self.keyless) fieldErrors({ key: 'Enter the enrolment key.' })
  const key = typed.toUpperCase()

  limitTries(ctx, 'key')
  // Before the check, so that sending many at once gives no more guesses.
  hit(triesOf(ctx), 60)
  await inTransaction(ctx, async (ctx) => {
    // The last place goes to one person, also when two ask for it at the same moment.
    await ctx.db.selectFrom('courses').select('id').where('id', '=', course.id).forNoKeyUpdate().execute()
    ctx.memo.clear()
    // One message for every reason, so it gives nothing away.
    if (!isYes(await rights.selfEnrol(ctx, course, key))) fieldErrors({ key: 'That key did not work. Check it with your teacher.' })
    const group = await joining.groupForKey(ctx, course, key)
    const endsAt = self.duration_days ? new Date(Date.now() + self.duration_days * day) : null
    const [added] = await enrol(ctx, course, [ctx.user.id], 'student', { method: 'self', endsAt })
    if (added === undefined) return
    if (group !== null) await addMembers(ctx, await ctx.db.selectFrom('groups').selectAll().where('id', '=', group).executeTakeFirstOrThrow(), [ctx.user.id])
    if (self.welcome) {
      const words: Record<string, string> = { name: ctx.user.name, course: course.title }
      const text = self.welcome_text?.trim() ? self.welcome_text.replace(/\{(name|course)\}/g, (_, word) => words[word] ?? '') : null
      await tellAdded(ctx, course, [ctx.user.id], 'student', { text })
    }
  })
  // A right key works once in each course, so this gives at most five more guesses for each course joined.
  forget(triesOf(ctx))
  ctx.memo.clear()
  return { enter: await inside(ctx, course), joined: true }
}

const same = (one: string, other: string): boolean => timingSafeEqual(...([one, other].map((text) => createHash('sha256').update(text).digest()) as [Buffer, Buffer]))

/** Read the course without joining it. */
export async function visit(ctx: PersonContext, course: Course, typed: string): Promise<void> {
  if (!(await guests.welcomesGuests(ctx, course))) missing()
  const password = await guests.guestPassword(ctx, course)
  if (password === null) return
  if (typed === '') fieldErrors({ password: 'Enter the password.' })
  limitTries(ctx, 'password')
  if (!same(password, typed)) {
    // Only wrong ones count, and a right one does not start the count anew: it can be sent again between guesses for another course.
    hit(triesOf(ctx), 60)
    fieldErrors({ password: 'That password did not work.' })
  }
  await guests.unlockForGuest(ctx, course)
}
