import { beforeAll, expect, test } from 'vitest'
import { z } from 'zod'
import { found, missing, refuse } from '../../server/core/errors.ts'
import { files } from '../../server/core/files.ts'
import { defineJob, enqueue } from '../../server/core/jobs.ts'
import { defineModule } from '../../server/core/module.ts'
import { notify } from '../../server/core/notify.ts'
import { open, person, router } from '../../server/core/trpc.ts'
import { addPlugins } from '../../server/modules/index.ts'
import { type Api, makeKit } from './index.ts'

const course = z.object({ id: z.number() })
const done: number[] = []
// A small module, so that the kit is tested without the modules of the program.
const trial = defineModule({
  name: 'trial',
  router: router({
    whoAmI: open.query(({ ctx }) => ctx.user?.name ?? null),
    show: person.input(course).query(async ({ ctx, input }) => {
      const role = await ctx.db.selectFrom('enrolments').select('role').where('course_id', '=', input.id).where('user_id', '=', ctx.user.id).executeTakeFirst()
      if (!role && ctx.user.site_role === 'member') missing()
      return role?.role ?? null
    }),
    rename: person.input(course.extend({ title: z.string().min(1) })).mutation(async ({ ctx, input }) => {
      const role = await ctx.db.selectFrom('enrolments').select('role').where('course_id', '=', input.id).where('user_id', '=', ctx.user.id).executeTakeFirst()
      if (!role && ctx.user.site_role === 'member') missing()
      if (role && role.role !== 'teacher') refuse()
      return found(await ctx.db.updateTable('courses').set({ title: input.title }).where('id', '=', input.id).returning('title').executeTakeFirst())
    }),
    later: person.input(course).mutation(({ ctx, input }) => enqueue(ctx, 'trial.note', input.id)),
  }),
  jobs: [
    defineJob({ name: 'trial.note', data: z.number(), run: async (_, id) => done.push(id) }),
    defineJob({
      name: 'trial.breaks',
      every: '0 3 * * *',
      run: async () => {
        throw new Error('No room left.')
      },
    }),
  ],
})
type Trial = ReturnType<(typeof trial.router)['createCaller']>
const trialOf = (api: Api) => (api as unknown as { trial: Trial }).trial

beforeAll(() => addPlugins([trial]))

test('a call is made as the person, and what changed about them counts at once', async () => {
  const t = await makeKit()
  const user = await t.make.user({ name: 'Nora Larsen' })
  expect(await trialOf(t.as(user)).whoAmI()).toBe('Nora Larsen')
  expect(await trialOf(t.as(null)).whoAmI()).toBeNull()

  await t.db.updateTable('users').set({ suspended_at: new Date() }).where('id', '=', user.id).execute()
  expect(await trialOf(t.as(user)).whoAmI()).toBeNull()
})

test('expectRights asks everybody', async () => {
  const t = await makeKit()
  const { id } = await t.make.course()
  const { expectRights, assistant, group, otherStudent, otherGroup } = await t.everybody({ id })

  const all = { stranger: 'ok', student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  await expectRights((api) => trialOf(api).show({ id }), { ...all, guest: 'login', stranger: 404 })
  await expectRights((api, _, role) => trialOf(api).rename({ id, title: role }), {
    ...all,
    guest: 'login',
    stranger: 404,
    student: 403,
    otherStudent: 403,
    assistant: 403,
  })
  expect((await t.db.selectFrom('courses').select('title').executeTakeFirstOrThrow()).title).toBe('administrator')
  await expect(expectRights((api) => trialOf(api).show({ id }), { ...all, guest: 'login' })).rejects.toThrow(/stranger/)

  const members = await t.db.selectFrom('group_members').select(['group_id', 'user_id']).execute()
  expect(members).toContainEqual({ group_id: group.id, user_id: assistant.id })
  expect(members).toContainEqual({ group_id: otherGroup.id, user_id: otherStudent.id })
})

test('jobs run now, by name or everything that waits', async () => {
  const t = await makeKit()
  const user = await t.make.user()
  await trialOf(t.as(user)).later({ id: 5 })
  expect(done).toEqual([])
  expect(await t.jobs.all()).toEqual(['trial.note'])
  await t.jobs.run('trial.note', 6)
  expect(done).toEqual([5, 6])
  await expect(t.jobs.run('trial.breaks')).rejects.toThrow('No room left.')

  await trialOf(t.as(user)).later({ id: 7 })
  const next = await makeKit()
  expect(await next.jobs.all()).toEqual([])
})

test('notices and mails can be read, of this test only', async () => {
  const t = await makeKit()
  const [nora, omar] = [await t.make.user(), await t.make.user()]
  await t.make.notification({ notifiable_id: nora.id })
  await notify(t.ctx, omar.id, { type: 'trial.news', title: 'Astronomy starts', url: '/courses/3' })
  expect(await t.notices(omar)).toEqual([expect.objectContaining({ type: 'trial.news', title: 'Astronomy starts', url: '/courses/3' })])

  expect(await t.mails()).toEqual([])
  await t.jobs.all()
  expect(await t.mails()).toEqual([expect.objectContaining({ to: omar.email, subject: 'Astronomy starts' })])
  expect(await (await makeKit()).mails()).toEqual([])
})

test('whole requests come from a page of this site, with the cookie of the person', async () => {
  const t = await makeKit()
  const user = await t.make.user({ name: 'Nora Larsen' })
  expect((await t.http(user).get('/api/trial.whoAmI')).json().result.data).toBe('Nora Larsen')

  const { id } = await t.make.course()
  expect((await t.http(user).post('/api/trial.later', { id })).statusCode).toBe(200)
  expect((await t.http(user).post('/api/trial.later', { id }, { origin: 'https://example.com' })).statusCode).toBe(403)

  const upload = await t.http(user).upload('notes.txt', 'What I saw')
  const file = await files.store(await t.ctxOf(user), { to: ['activity', 1], collection: 'trial', upload })
  expect(file).toMatchObject({ name: 'notes.txt', mime: 'text/plain', size: 10, uploaded_by: user.id })
})

test('expectRights understands the answers of whole requests', async () => {
  const t = await makeKit()
  const { expectRights } = await t.everybody(await t.make.course())
  const nowhere = { stranger: 404, student: 404, otherStudent: 404, assistant: 404, teacher: 404, manager: 404, administrator: 404 } as const
  await expectRights((_, person) => t.http(person).get('/files/1'), { ...nowhere, guest: 'login' })
})
