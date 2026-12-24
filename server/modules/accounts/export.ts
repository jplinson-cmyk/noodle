import { createWriteStream, existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import type { Context } from '../../core/context.ts'
import { type ZipEntry, zipOf } from '../../core/download.ts'
import { cleanName, onDisk } from '../../core/files.ts'
import { modules } from '../../core/module.ts'
import { userColumns } from '../../core/session.ts'
import { asPerson } from '../../rights/facts.ts'
import { shownFields } from './custom-fields.ts'

/** Own work, private files, picture and files in what the person wrote, but not feedback written for others. */
const own = ['user', 'submission', 'post', 'quiz_attempt', 'glossary_entry', 'record', 'wiki_page', 'workshop_submission']

/** Everything this site knows from one person. Each module answers for its part, as that person, so with only what they may see already. */
export async function writeExport(ctx: Context, userId: number, to: string): Promise<void> {
  const user = await ctx.db.selectFrom('users').select(userColumns).where('id', '=', userId).executeTakeFirstOrThrow()
  const theirs = asPerson(ctx, user)
  const data: Record<string, unknown> = { exported_at: new Date().toISOString() }
  for (const module of modules()) Object.assign(data, await module.ownData?.(theirs, userId))
  const files = await ctx.db
    .selectFrom('files')
    .select(['id', 'name', 'path'])
    .where('uploaded_by', '=', userId)
    .where('attachable_type', 'in', own)
    .where('collection', '!=', 'feedback')
    .orderBy('id')
    .execute()

  const entries: ZipEntry[] = [{ name: 'data.json', content: JSON.stringify(data, null, 2) }]
  for (const { id, name, path } of files) if (existsSync(onDisk(path))) entries.push({ name: `files/${id}-${cleanName(name)}`, path })
  await mkdir(dirname(to), { recursive: true })
  await pipeline(zipOf(entries), createWriteStream(to, { flags: 'wx' }))
}

/** The part of this module. */
export async function ownData(ctx: Context, userId: number): Promise<Record<string, unknown>> {
  const { db } = ctx
  const account = await db
    .selectFrom('users')
    .select([
      'name',
      'email',
      'timezone',
      'country',
      'city',
      'description',
      'interests',
      'web_page',
      'phone',
      'email_notifications',
      'created_at',
      'last_login_at',
      'last_access_at',
    ])
    .where('id', '=', userId)
    .executeTakeFirst()
  const fields = ctx.user ? await shownFields({ ...ctx, user: ctx.user, session: { id: '', user_id: userId, data: {} } }, userId) : []
  const chosen = await db.selectFrom('user_preferences').select(['name', 'value']).where('user_id', '=', userId).orderBy('name').execute()
  return {
    account,
    profile_fields: Object.fromEntries(fields.map(({ label, value }) => [label, value])),
    preferences: Object.fromEntries(chosen.map(({ name, value }) => [name, value])),
    policies_agreed: await db
      .selectFrom('policy_agreements')
      .innerJoin('policies', 'policies.id', 'policy_agreements.policy_id')
      .select(['policies.title as policy', 'policy_agreements.version', 'policy_agreements.agreed_at'])
      .where('policy_agreements.user_id', '=', userId)
      .orderBy('policy_agreements.id')
      .execute(),
    passkeys: await db.selectFrom('passkeys').select(['name', 'created_at', 'last_used_at']).where('user_id', '=', userId).orderBy('id').execute(),
    sign_ins: await db.selectFrom('audit_events').select(['created_at', 'ip_address']).where('user_id', '=', userId).where('name', '=', 'user.login').orderBy('id').execute(),
  }
}
