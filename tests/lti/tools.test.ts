import { beforeEach, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { decrypt } from '../../server/core/secret.ts'
import { resultId } from '../../server/modules/lti/seal.ts'
import type { ToolForm } from '../../shared/lti.ts'
import type { Row } from '../kit/index.ts'
import { makeScene, type Scene, strangeKey, toolKey, wrong } from './scene.ts'

let s: Scene
let administrator: Row<'users'>
beforeEach(async () => {
  s = await makeScene()
  administrator = await s.t.make.administrator()
})

/** The page of the site, or of the course, as this person uses it. */
function page(user: Row<'users'>, courseId: number | null = s.course.id) {
  const api = s.t.as(user).lti
  const save = async (toolId: number | null, values: Partial<ToolForm>) => {
    const { form } = await api.tool({ courseId, toolId })
    await api.saveTool({ courseId, toolId, form: { ...form, ...values } })
  }
  return {
    save,
    list: () => api.tools({ courseId }),
    tool: (toolId: number) => api.tool({ courseId, toolId }),
    delete: (toolId: number) => api.deleteTool({ courseId, toolId }),
  }
}
const old: Partial<ToolForm> = { name: 'Mine', url: 'https://mine.example/', version: '1.1', consumer_key: 'key', secret: 'hush hush' }
const byName = (name: string) => s.db.selectFrom('lti_tools').selectAll().where('name', '=', name).executeTakeFirstOrThrow()

test('an administrator adds a tool for every course', async () => {
  const site = page(administrator, null)
  const first = { name: 'Site tool', url: 'https://tool.example/', login_url: 'https://tool.example/login', redirects: 'https://tool.example/a\nnonsense' }
  await expect(site.save(null, {})).rejects.toThrow()
  await expect(site.save(null, { ...first, url: 'javascript:alert(1)' })).rejects.toThrow(/http/)
  await expect(site.save(null, first)).rejects.toThrow('is not the web address of a tool.')
  const right = { ...first, redirects: 'https://tool.example/a\n\nhttps://tool.example/b ', accepts_grades: true }
  await expect(site.save(null, right)).rejects.toThrow('Paste the public key of the tool.')
  for (const public_key of [toolKey.privateKey, 'https://tool.example/key', strangeKey.publicKey.slice(0, 200)]) {
    await expect(site.save(null, { ...right, public_key })).rejects.toMatchObject(wrong({ public_key: expect.stringContaining('Paste an RSA public key of at least 2048 bits') }))
  }
  await site.save(null, { ...right, public_key: toolKey.publicKey })
  const tool = await byName('Site tool')
  expect(tool).toMatchObject({
    course_id: null,
    redirect_urls: ['https://tool.example/a', 'https://tool.example/b'],
    client_id: expect.stringMatching(/^[a-z0-9]{24}$/),
    secret: null,
  })

  await s.add(tool)
  await s.change(await s.add(tool), { deleted_at: new Date() })
  const { tools, shared, platform } = await site.list()
  expect(tools).toMatchObject([{ id: tool.id, uses: 1 }])
  expect(shared).toEqual([])
  expect(platform).toEqual({
    'Platform ID': config.url.origin,
    'Deployment ID': '1',
    'Public keyset address': `${config.url.origin}/lti/keys`,
    'Authentication request address': `${config.url.origin}/lti/auth`,
    'Access token address': `${config.url.origin}/lti/token`,
  })

  // The number that the tool knows the site by stays the same.
  await site.save(tool.id, { name: 'Still the site' })
  expect(await byName('Still the site')).toMatchObject({ client_id: tool.client_id, public_key: tool.public_key })
  await site.delete(tool.id)
  expect((await site.list()).tools).toEqual([])
  expect(await s.db.selectFrom('audit_events').select('name').where('name', 'like', 'lti_tool.%').orderBy('id').execute()).toEqual(
    ['added', 'changed', 'deleted'].map((what) => ({ name: `lti_tool.${what}` })),
  )
})

test('a teacher adds one for this course, and cannot touch those of the site', async () => {
  const site = await s.modern({ name: 'Site tool' })
  await s.modern({ name: 'Switched off', is_enabled: false })
  const elsewhere = await s.old({ name: 'Elsewhere', course_id: (await s.t.make.course()).id })
  const mine = page(s.teacher)
  expect(await mine.list()).toMatchObject({ tools: [], shared: [{ id: site.id, name: 'Site tool' }] })
  for (const { id } of [site, elsewhere]) {
    await expect(mine.tool(id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(mine.delete(id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  }

  await expect(mine.save(null, { ...old, consumer_key: '' })).rejects.toThrow('Enter the key')
  await expect(mine.save(null, { ...old, secret: ' ' })).rejects.toMatchObject(wrong({ secret: 'Enter the secret that the tool gives you.' }))
  await mine.save(null, { ...old, accepts_grades: true })
  const tool = await byName('Mine')
  expect(tool).toMatchObject({ course_id: s.course.id, accepts_grades: true, redirect_urls: null })
  expect(decrypt(tool.secret ?? '')).toBe('hush hush')

  // The secret never comes back, and blank keeps it.
  const { form, hasSecret } = await mine.tool(tool.id)
  expect([form.secret, hasSecret]).toEqual(['', true])
  await mine.save(tool.id, { name: 'Still mine' })
  expect((await byName('Still mine')).secret).toBe(tool.secret)
  const known = [form, await mine.list(), await s.db.selectFrom('lti_tools').selectAll().execute(), await s.db.selectFrom('audit_events').selectAll().execute()]
  expect(JSON.stringify(known)).not.toContain('hush')

  // Another version does not lose what the first one needs.
  await mine.save(tool.id, { version: '1.3', login_url: 'https://mine.example/login', redirects: 'https://mine.example/back', public_key: toolKey.publicKey })
  await mine.save(tool.id, { version: '1.1', login_url: 'not on the screen' })
  expect(await byName('Still mine')).toMatchObject({ secret: tool.secret, login_url: 'https://mine.example/login', redirect_urls: ['https://mine.example/back'] })

  await mine.delete(tool.id)
  await expect(mine.tool(tool.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('only an administrator lets a course tool receive names', async () => {
  const [mine, admin] = [page(s.teacher), page(administrator)]
  await mine.save(null, { ...old, shares_name: true, shares_email: true })
  const { id } = await byName('Mine')
  const shares = async () => {
    const { shares_name, shares_email } = await s.db.selectFrom('lti_tools').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
    return [shares_name, shares_email]
  }
  expect(await shares()).toEqual([false, false])
  expect([(await mine.tool(id)).maySharePeople, (await admin.tool(id)).maySharePeople]).toEqual([false, true])

  // The approval survives a new name, but not another address or a tool that came back switched off.
  const allowed = async (values: Partial<ToolForm>) => {
    await admin.save(id, { shares_name: true, shares_email: false, is_enabled: true })
    expect(await shares()).toEqual([true, false])
    await mine.save(id, values)
    return shares()
  }
  expect(await allowed({ name: 'Renamed', shares_email: true })).toEqual([true, false])
  expect(await allowed({ secret: 'a new secret' })).toEqual([true, false])
  expect(await allowed({ url: 'https://other.example/' })).toEqual([false, false])
  expect(await allowed({ consumer_key: 'other' })).toEqual([false, false])
  const modern = { version: '1.3', login_url: 'https://mine.example/login', redirects: 'https://mine.example/back' } as const
  expect(await allowed(modern)).toEqual([false, false])
  expect(await allowed({ description: 'New words' })).toEqual([true, false])
  expect(await allowed({ redirects: 'https://mine.example/back\nhttps://mine.example/other' })).toEqual([false, false])
  await s.set({ id }, { is_enabled: false, shares_email: true })
  await mine.save(id, { is_enabled: true })
  expect(await shares()).toEqual([false, false])
})

test('a tool cannot be a page of this site', async () => {
  const own = `https://${config.url.hostname.toUpperCase()}:8443/files/1`
  const site = page(administrator, null)
  const ours = 'A tool cannot be a page of this site.'
  await expect(site.save(null, { name: 'Trick', url: own, login_url: own, redirects: own })).rejects.toMatchObject(
    wrong({ url: ours, login_url: ours, redirects: `"${own}" is not the web address of a tool.` }),
  )
  const address = 'https://tool.example'
  await site.save(null, { name: 'Trick', url: address, login_url: address, redirects: address })
})

test('the settings only take tools and addresses that fit', async () => {
  const tool = await s.old()
  const chosen = { lti_tool_id: tool.id, url: 'https://TOOL.example/unit/2', custom_params: 'chapter=3', container: 'window', max_points: 20, pass_points: 5 } as const
  const activity = await s.add(tool, chosen)
  const settings = async ({ id }: { id: number }) => (await s.t.as(s.teacher).content.editForm({ activityId: id })).values.settings
  expect(await settings(activity)).toEqual(chosen)

  const foreign = await s.old({ course_id: (await s.t.make.course()).id })
  const off = await s.old({ is_enabled: false })
  const list = 'Choose one of the tools in the list.'
  for (const lti_tool_id of [null, foreign.id, off.id]) await expect(s.edit(activity, { lti_tool_id })).rejects.toMatchObject(wrong({ 'settings.lti_tool_id': list }))
  for (const url of ['https://evil.example/unit/2', 'http://tool.example/unit/2', 'https://tool.example:8443/']) {
    await expect(s.edit(activity, { url })).rejects.toMatchObject(wrong({ 'settings.url': 'The address must be on the same site as the tool: https://tool.example.' }))
  }
  await expect(s.edit(activity, { url: 'javascript:alert(1)' })).rejects.toMatchObject(wrong({ 'settings.url': expect.stringContaining('http') }))
  await expect(s.edit(activity, { pass_points: 21 })).rejects.toMatchObject(wrong({ 'settings.pass_points': expect.stringContaining('maximum') }))
  await expect(s.edit(activity, { max_points: 0 })).rejects.toMatchObject(wrong({ 'settings.max_points': 'Use more than 0.' }))

  expect(await s.t.as(s.teacher).lti.choices({ courseId: s.course.id })).toEqual([{ id: tool.id, name: 'Quiz maker', accepts_grades: true }])

  const copy = await duplicateActivity(s.t.ctx, activity)
  expect(await settings(copy)).toEqual(chosen)
  // Into a course that cannot use the tool: the page there says so.
  await s.set(tool, { course_id: s.course.id })
  const section = await s.t.make.section()
  const there = await duplicateActivity(s.t.ctx, activity, section)
  expect(await s.t.as(administrator).lti.view({ activityId: there.id })).toEqual({ title: 'Reefs', tool: null })
  expect(await s.db.selectFrom('grade_items').select('max_points').where('activity_id', '=', there.id).executeTakeFirst()).toEqual({ max_points: 20 })
})

test('a tool without grades has no column and cannot be passed', async () => {
  const tool = await s.old()
  const activity = await s.add(tool, { max_points: 20 })
  await s.outcome(resultId(activity.id, tool.id, s.student.id), { score: '0.75' })
  expect(await s.points(activity)).toBe(15)
  const silent = await s.old({ name: 'Silent', accepts_grades: false })

  // Not by switching grades off for the tool, and not by choosing another tool.
  const off = () => page(administrator, null).save(tool.id, { accepts_grades: false })
  await s.change(activity, { completion_rule: 'passed' })
  await expect(off()).rejects.toMatchObject(wrong({ accepts_grades: 'Activities with this tool are complete when a student passes. Change that first.' }))
  await s.change(activity, { completion_rule: 'viewed' })
  await off()
  await s.set(tool, { accepts_grades: true })
  await s.db.updateTable('courses').set({ completion_enabled: true }).where('id', '=', s.course.id).execute()
  for (const completion_rule of ['passed', 'graded'] as const) {
    await expect(s.edit(activity, { lti_tool_id: silent.id }, { completion_rule })).rejects.toMatchObject(
      wrong({ completion_rule: 'This tool cannot send grades back. Choose another completion rule.' }),
    )
  }

  await s.edit(activity, { lti_tool_id: silent.id })
  const column = () => s.db.selectFrom('grade_items').select('id').where('activity_id', '=', activity.id).where('deleted_at', 'is', null).execute()
  expect(await column()).toEqual([])

  // A score that comes in after the tool may send them again brings the column back.
  await s.set(silent, { accepts_grades: true })
  expect((await s.outcome(resultId(activity.id, silent.id, s.student.id))).body).toContain('success')
  expect([await s.points(activity), (await column()).length]).toEqual([16, 1])
})

test('the page of the activity says what the tool receives', async () => {
  const tool = await s.old({ shares_name: true })
  const activity = await s.add(tool)
  const view = () => s.t.as(s.student).lti.view({ activityId: activity.id })
  expect(await view()).toEqual({ title: 'Reefs', tool: { name: 'Quiz maker', sharesName: true, sharesEmail: false, container: 'embed' } })
  await s.edit(activity, { container: 'window' })
  expect((await view()).tool?.container).toBe('window')

  await s.set(tool, { deleted_at: new Date() })
  expect((await view()).tool).toBeNull()
  expect((await s.launch(s.student, activity)).statusCode).toBe(404)
})

test('who may do what', async () => {
  const activity = await s.add(await s.old())
  const own = await s.old({ course_id: s.course.id })
  const { id: courseId } = s.course
  const { expectRights } = await s.t.everybody(s.course)
  const readers = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const teachers = { ...readers, student: 403, otherStudent: 403, assistant: 403 } as const
  const administrators = { ...teachers, stranger: 403, teacher: 403, manager: 403 } as const
  const { form } = await s.t.as(s.teacher).lti.tool({ courseId, toolId: own.id })

  await expectRights((api) => api.lti.view({ activityId: activity.id }), readers)
  await expectRights((api) => api.lti.choices({ courseId }), teachers)
  await expectRights((api) => api.lti.tools({ courseId }), teachers)
  await expectRights((api) => api.lti.tool({ courseId, toolId: own.id }), teachers)
  await expectRights((api) => api.lti.saveTool({ courseId, toolId: own.id, form }), teachers)
  await expectRights((api) => api.lti.tools({ courseId: null }), administrators)
  await expectRights((api) => api.lti.tool({ courseId: null, toolId: null }), administrators)
  await expectRights((api) => api.lti.saveTool({ courseId: null, toolId: null, form: { ...form, secret: 'x' } }), administrators)

  // Each time another one, because it can be deleted once.
  const deletable = { [courseId]: courseId, null: null } as Record<string, number | null>
  for (const [name, expected] of [[String(courseId), teachers] as const, ['null', administrators] as const]) {
    const course_id = deletable[name] ?? null
    await expectRights(async (api) => api.lti.deleteTool({ courseId: course_id, toolId: (await s.old({ course_id })).id }), expected)
  }
  await expect(s.t.as(s.teacher).lti.view({ activityId: (await s.t.make.page({ course_id: courseId })).id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
})
