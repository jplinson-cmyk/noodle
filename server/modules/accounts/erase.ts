import { rm } from 'node:fs/promises'
import { sql } from 'kysely'
import { audit } from '../../core/audit.ts'
import { afterCommit, type Context, inTransaction } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { files, onDisk } from '../../core/files.ts'
import { leaveAll } from '../../core/groups.ts'
import { emit, modules } from '../../core/module.ts'
import { endSessions } from '../../core/session.ts'
import { noPassword } from './passwords.ts'

/** Stops when this is the last administrator who can work. Two who leave at the same moment wait for each other. */
export async function keepAnAdministrator(ctx: Context, userId: number): Promise<void> {
  const left = await ctx.db
    .selectFrom('users')
    .select('id')
    .where('site_role', '=', 'admin')
    .where('suspended_at', 'is', null)
    .where('erased_at', 'is', null)
    .orderBy('id')
    .forUpdate()
    .execute()
  if (left.length === 1 && left[0]?.id === userId) fieldErrors({ account: 'The site needs at least one active administrator.' })
}

/**
 * Takes a person out of the site: name, address, profile, files and everything the modules know that is only theirs.
 * Their marks and work stay in the courses under "Former user". Ask rights/user.erase first.
 */
export const eraseAccount = (ctx: Context, userId: number): Promise<void> =>
  inTransaction(ctx, async (ctx) => {
    const { db } = ctx
    await keepAnAdministrator(ctx, userId)
    const before = found(await db.selectFrom('users').select(['name', 'email']).where('id', '=', userId).where('erased_at', 'is', null).forUpdate().executeTakeFirst())
    const now = new Date()

    await endSessions(ctx, userId)
    const ended = await db
      .updateTable('enrolments')
      .set({ ended_at: now, updated_at: now })
      .where('user_id', '=', userId)
      .where('ended_at', 'is', null)
      .returning(['course_id', 'role'])
      .execute()
    for (const { course_id: courseId, role } of ended) {
      await leaveAll(ctx, courseId, [userId])
      await audit(ctx, 'enrolment.ended', { subject: ['user', userId], courseId, data: { role } })
      await emit(ctx, 'enrolment.ended', { courseId, userIds: [userId] })
    }
    for (const module of modules()) await module.erase?.(ctx, userId)

    await db
      .updateTable('users')
      .set({
        name: `Former user #${userId}`,
        email: `erased-${userId}@example.invalid`,
        email_verified_at: null,
        password: await noPassword(),
        remember_token: null,
        site_role: 'member',
        timezone: null,
        email_notifications: false,
        must_change_password: false,
        two_factor_secret: null,
        two_factor_recovery_codes: null,
        two_factor_confirmed_at: null,
        country: null,
        city: null,
        description: null,
        interests: null,
        web_page: null,
        phone: null,
        email_visibility: 'hidden',
        avatar_file_id: null,
        avatar_description: null,
        calendar_token: null,
        suspended_at: sql<Date>`coalesce(suspended_at, ${now})`,
        erased_at: now,
        updated_at: now,
      })
      .where('id', '=', userId)
      .execute()

    // The picture and the private files.
    await files.remove(ctx, ...(await files.of(ctx, 'user', userId)))
    await db.deleteFrom('password_reset_tokens').where('email', '=', before.email).execute()
    for (const table of ['profile_values', 'cohort_members', 'user_preferences', 'passkeys'] as const) await db.deleteFrom(table).where('user_id', '=', userId).execute()

    // Their own notices, and those that other people got about them, which have the name in their text.
    await db
      .deleteFrom('notifications')
      .where(
        sql<boolean>`notifiable_id = ${userId} or data::jsonb @> ${JSON.stringify({ sender_id: userId })}::jsonb or data::jsonb @> ${JSON.stringify({ about_id: userId })}::jsonb`,
      )
      .execute()

    // Where they signed in from. That they did stays in the log.
    await db
      .updateTable('audit_events')
      .set({ ip_address: null })
      .where('ip_address', 'is not', null)
      .where((e) => e.or([e('user_id', '=', userId), e.and([e('subject_type', '=', 'user'), e('subject_id', '=', userId)])]))
      .execute()
    // Noodle 1 once wrote the name itself into the log, where only the name can find it.
    await db
      .updateTable('audit_events')
      .set({ data: sql`jsonb_set(data::jsonb, '{student}', 'null')::json` })
      .where('name', '=', 'completion.changed')
      .where('course_id', 'in', (e) => e.selectFrom('enrolments').select('course_id').where('user_id', '=', userId))
      .where(sql<boolean>`data::jsonb ->> 'student' = ${before.name}`)
      .execute()

    const copies = await db.selectFrom('data_requests').select('path').where('user_id', '=', userId).where('path', 'is not', null).execute()
    await db
      .updateTable('data_requests')
      .set({ note: null, path: null, status: sql<string>`case when path is null then status else 'expired' end` })
      .where('user_id', '=', userId)
      .execute()
    await afterCommit(ctx, () => Promise.all(copies.map(({ path }) => rm(onDisk(path as string), { force: true }))))

    await audit(ctx, 'user.erased', { subject: ['user', userId] })
  })
