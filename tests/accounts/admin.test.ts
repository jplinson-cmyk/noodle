import { spawnSync } from 'node:child_process'
import { expect, test } from 'vitest'
import { config, root } from '../../server/config.ts'
import { makeKit } from '../kit/index.ts'

test('somebody with the PC makes the first administrator, who then chooses a password', async () => {
  const t = await makeKit()
  const admin = (...words: string[]) =>
    spawnSync(process.execPath, ['server/admin.ts', ...words], { cwd: root, encoding: 'utf8', env: { ...process.env, DB_DATABASE: config.database.database } })

  const { stdout, stderr, status } = admin('Ada Lindqvist', 'First@Example.com')
  expect([stderr, status]).toEqual(['', 0])
  const user = await t.db.selectFrom('users').selectAll().executeTakeFirstOrThrow()
  expect(user).toMatchObject({ name: 'Ada Lindqvist', email: 'first@example.com', site_role: 'admin', email_verified_at: null })
  await t.jobs.all()
  expect((await t.mails()).map((mail) => mail.to)).toEqual(['first@example.com'])

  const link = new URL(/http\S+/.exec(stdout)?.[0] ?? '')
  const [, , id, key] = link.pathname.split('/')
  const password = 'Long enough 1!'
  const { expires = '', signature = '' } = Object.fromEntries(link.searchParams)
  await t.as(null).accounts.acceptInvitation({ user: Number(id), key: String(key), expires, signature, password, password_confirmation: password })
  expect((await t.db.selectFrom('users').select('email_verified_at').executeTakeFirstOrThrow()).email_verified_at).not.toBeNull()

  expect(admin('Ada Again', 'first@example.com')).toMatchObject({ status: 1, stderr: 'The email has already been taken.\n' })
  expect(admin('Ada')).toMatchObject({ status: 1 })
  expect(await t.db.selectFrom('users').select('id').execute()).toHaveLength(1)
}, 120_000) // it starts Node three times
