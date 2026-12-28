import { expect, test } from 'vitest'
import { decrypt } from '../../server/core/secret.ts'
import { type AutoCreateForm, newGroup, newGrouping, newGroups } from '../../shared/groups.ts'
import type { Outcome, Role } from '../kit/index.ts'
import { makeClass, queries, refused, selfForm, wrong } from '../people/class.ts'

async function start(given: Parameters<typeof makeClass>[0] = {}) {
  const all = await makeClass(given)
  const { t, courseId, teacher } = all
  const api = t.as(teacher).groups
  return {
    ...all,
    api,
    list: async () => (await api.list({ courseId })).groups.map((group) => group.name),
    save: (form: Partial<typeof newGroup>, groupId: number | null = null) => api.save({ courseId, groupId, form: { ...newGroup, ...form } }),
    auto: (form: Partial<AutoCreateForm>, seed = 7) => api.autoCreate({ courseId, seed, form: { ...newGroups, ...form } }),
    group: (id: number) => t.db.selectFrom('groups').selectAll().where('id', '=', id).executeTakeFirst(),
    file: async (content: string | Buffer, name = 'groups.csv') => api.importFile({ courseId, file: await t.http(teacher).upload(name, content) }),
  }
}

test('a group is created, edited and deleted on the page', async () => {
  const { t, api, save, group, courseId, course, student, enrolmentOf, list } = await start()
  const red = await save({ name: ' Red ', id_number: ' R1 ', description: 'We meet on **Monday**.', messaging: true, enrolment_key: ' secret1 ' })
  const row = await group(red)
  expect(row).toMatchObject({ name: 'Red', id_number: 'R1', messaging: true, visibility: 'all' })
  // The key is in capitals and nobody reads it in the database.
  expect(row?.enrolment_key).not.toContain('SECRET1')
  expect(decrypt(row?.enrolment_key ?? '')).toBe('SECRET1')
  expect((await api.group({ courseId, groupId: red })).values).toMatchObject({ name: 'Red', enrolment_key: 'SECRET1', messaging: true })
  // No list sends it.
  expect(JSON.stringify([await api.list({ courseId }), await api.overview({ courseId }), await api.groupings({ courseId })])).not.toMatch(/SECRET1|enrolment_key/)

  // What the browser finds itself has the place in the call in its name.
  expect(await wrong(save({ name: '' }))).toEqual({ 'form.name': 'Enter a name.' })
  expect(await wrong(save({ name: 'red' }))).toHaveProperty('name')
  expect(await wrong(save({ name: 'Blue', id_number: 'R1' }))).toHaveProperty('id_number')
  expect(await wrong(save({ name: 'Blue', enrolment_key: 'Secret1' }))).toEqual({ enrolment_key: 'This key is used already in this course. Choose another.' })
  expect(await wrong(save({ name: 'Blue', enrolment_key: 'abc' }))).toEqual({ 'form.enrolment_key': 'Use at least 4 characters.' })

  await t.make.groupMember({ group_id: red, user_id: student.id })
  expect(await wrong(save({ name: 'Red', visibility: 'none' }, red))).toEqual({ visibility: 'This cannot change while the group has members.' })
  // Its own name, number and key are no hindrance.
  await save({ name: 'Crimson', id_number: 'R1', enrolment_key: 'SECRET1' }, red)
  expect(await group(red)).toMatchObject({ name: 'Crimson', description: null })
  const { open } = await api.list({ courseId, chosen: red })
  expect(open).toEqual({ id: red, name: 'Crimson', description: null, members: [{ id: student.id, name: student.name, role: 'student', picture: null }] })

  await t.make.groupingGroup({ group_id: red, grouping_id: (await t.make.grouping({ course_id: course.id })).id })
  await api.remove({ courseId, groupId: red })
  expect(await list()).toEqual([])
  expect((await enrolmentOf(student)).ended_at).toBeNull()
  const events = await t.db.selectFrom('audit_events').select('name').where('name', 'like', 'group.%').orderBy('id').execute()
  expect(events.map((event) => event.name)).toEqual(['group.created', 'group.updated', 'group.deleted'])
})

test('the key of the course is no key for a group, and the other way round', async () => {
  const { save, as, teacher, courseId } = await start()
  await as(teacher).saveSelf({ courseId, form: selfForm })
  expect(await wrong(save({ name: 'Red', enrolment_key: 'LetMeIn1' }))).toHaveProperty('enrolment_key')
  await save({ name: 'Red', enrolment_key: 'redteam1' })
  expect(await wrong(as(teacher).saveSelf({ courseId, form: { ...selfForm, key: 'RedTeam1' } }))).toHaveProperty('key')
})

test('two people who save at once cannot give one key or one name to two groups', async () => {
  const { save, list } = await start()
  const keys = await Promise.allSettled(['Red', 'Blue', 'Green'].map((name) => save({ name, enrolment_key: 'same-key' })))
  expect(keys.filter((one) => one.status === 'fulfilled')).toHaveLength(1)
  const names = await Promise.allSettled(['Gold', 'gold', 'GOLD'].map((name) => save({ name })))
  expect(names.filter((one) => one.status === 'fulfilled')).toHaveLength(1)
  expect(await list()).toHaveLength(2)
})

test('a group with work that belongs to it stays', async () => {
  const { t, api, courseId, student, course } = await start()
  const red = await t.make.groupOf(course, [student], { name: 'Red' })
  const activity = await t.make.assignment({ course_id: courseId })
  await t.db.insertInto('assignment_overrides').values({ activity_id: activity.id, group_id: red.id }).execute()
  await expect(api.remove({ courseId, groupId: red.id })).rejects.toMatchObject({ code: 'CONFLICT', message: 'This group is still used by an activity, so it cannot be deleted.' })
  expect((await api.list({ courseId })).groups).toEqual([{ id: red.id, name: 'Red', members: 1 }])
})

test('members are added and removed in two lists', async () => {
  const { t, api, courseId, course, student, outsider } = await start()
  const red = await t.make.group({ course_id: courseId, name: 'Red' })
  await t.make.groupOf(course, [student], { name: 'Blue' })
  const lists = async () => {
    const { people } = await api.members({ courseId, groupId: red.id })
    return people.map(({ name, inside, groups }) => [name, inside, groups])
  }
  expect(await lists()).toEqual([
    ['Theo Teacher', false, 0],
    ['Zoe Yang', false, 1],
  ])
  expect(await api.addMembers({ courseId, groupId: red.id, people: [student.id, outsider.id] })).toBe(1)
  expect(await lists()).toEqual([
    ['Theo Teacher', false, 0],
    ['Zoe Yang', true, 2],
  ])
  expect(await api.removeMembers({ courseId, groupId: red.id, people: [student.id, outsider.id] })).toBe(1)
  expect(await lists()).toEqual([
    ['Theo Teacher', false, 0],
    ['Zoe Yang', false, 1],
  ])
})

test('groups come from a file', async () => {
  const { t, api, courseId, file, list, course } = await start()
  await t.make.groupOf(course, [], { name: 'Red' })
  await t.make.grouping({ course_id: courseId, name: 'Labs' })
  const rows = [
    '\ufeffName, ID number,grouping,enrolment_key,colour',
    'Blue,B1,Labs,blue-key,x',
    'red,,,,',
    'Green,,Field trip,BLUE-key,',
    'green,,,,',
    ',,Labs,,',
    `${'x'.repeat(151)},,,,`,
    '',
    'Gold,,Labs,abc,',
  ]
  expect(await file(rows.join('\r\n'))).toEqual({ made: 3, skipped: 4 })
  expect(await list()).toEqual(['Blue', 'Gold', 'Green', 'Red'])

  const made = await t.db.selectFrom('groups').select(['name', 'id_number', 'enrolment_key']).where('course_id', '=', courseId).orderBy('name').execute()
  // A key that is taken or too short is left out, the group is made.
  expect(made.map((group) => [group.name, group.id_number, group.enrolment_key && decrypt(group.enrolment_key)])).toEqual([
    ['Blue', 'B1', 'BLUE-KEY'],
    ['Gold', null, null],
    ['Green', null, null],
    ['Red', null, null],
  ])
  const { groupings } = await api.groupings({ courseId })
  expect(groupings.map((grouping) => [grouping.name, grouping.groups])).toEqual([
    ['Field trip', ['Green']],
    ['Labs', ['Blue', 'Gold']],
  ])
})

test('a file without a name column, of another kind or too large makes nothing', async () => {
  const { file, list, api, courseId } = await start()
  expect(await wrong(file('title,grouping\nRed,Labs\n'))).toEqual({ file: 'The first row must hold column names, with at least "name".' })
  expect(await wrong(file(''))).toHaveProperty('file')
  expect(await wrong(file('name\nRed\n', 'groups.pdf'))).toHaveProperty('file')
  expect(await wrong(file(`name\n${'x'.repeat(1024 * 1024)}`))).toHaveProperty('file')
  expect(await wrong(api.importFile({ courseId, file: null }))).toHaveProperty('file')
  expect(await list()).toEqual([])
})

test('at most a thousand rows of a file are read, and the rest is told', async () => {
  const { file, list } = await start()
  expect(await file(`name;id_number\n${Array.from({ length: 1003 }, (_, i) => `Team ${i};`).join('\n')}`)).toEqual({ made: 1000, skipped: 3 })
  expect((await list()).slice(0, 3)).toEqual(['Team 0', 'Team 1', 'Team 2'])
}, 60_000)

test('a grouping takes only groups of its course, and keeps those the person does not see', async () => {
  const { t, api, courseId, course } = await start()
  const red = await t.make.group({ course_id: courseId, name: 'Red 10' })
  const blue = await t.make.group({ course_id: courseId, name: 'Red 9' })
  const foreign = await t.make.group({ name: 'Foreign' })
  await api.saveGrouping({ courseId, groupingId: null, form: { ...newGrouping, name: ' Labs ', id_number: 'L1' } })
  const labs = (await api.groupings({ courseId })).groupings[0]?.id as number
  expect(await wrong(api.saveGrouping({ courseId, groupingId: null, form: { ...newGrouping, name: 'labs' } }))).toHaveProperty('name')
  expect(await wrong(api.saveGrouping({ courseId, groupingId: null, form: { ...newGrouping, name: 'Trips', id_number: 'L1' } }))).toHaveProperty('id_number')
  await api.saveGrouping({ courseId, groupingId: labs, form: { ...newGrouping, name: 'Labs', description: 'Two rooms.' } })
  expect((await api.grouping({ courseId, groupingId: labs })).values).toEqual({ name: 'Labs', id_number: '', description: 'Two rooms.' })

  await api.chooseGroups({ courseId, groupingId: labs, groups: [red.id, blue.id, foreign.id] })
  expect((await api.groupings({ courseId })).groupings).toEqual([{ id: labs, name: 'Labs', groups: ['Red 9', 'Red 10'] }])
  await api.chooseGroups({ courseId, groupingId: labs, groups: [red.id] })
  expect((await api.grouping({ courseId, groupingId: labs })).groups).toEqual([red.id])
  expect(await t.db.selectFrom('grouping_groups').selectAll().where('group_id', '=', foreign.id).execute()).toEqual([])

  await t.db.updateTable('courses').set({ default_grouping_id: labs }).where('id', '=', course.id).execute()
  await expect(api.removeGrouping({ courseId, groupingId: labs })).rejects.toMatchObject({ code: 'CONFLICT' })
})

test('automatic groups are previewed, and made in a new grouping', async () => {
  const { t, api, auto, list, course, courseId } = await start()
  await t.make.student(course)
  expect(await wrong(auto({ scheme: 'Same name', count: 2 }))).toEqual({ 'form.scheme': 'Put @ or # in the name, so every group gets its own.' })
  expect(await wrong(auto({ count: 501 }))).toEqual({ 'form.count': 'Enter a whole number from 1 to 500.' })
  expect(await wrong(auto({ count: 2, grouping: 'new' }))).toEqual({ 'form.grouping_name': 'Enter a name for the grouping.' })
  const teams = { scheme: 'Team #', count: 2, grouping: 'new', grouping_name: 'Teams' } as const
  const preview = await auto(teams)
  expect(preview.map((group) => [group.name, group.people.length])).toEqual([
    ['Team 1', 1],
    ['Team 2', 1],
  ])
  expect([await list(), (await api.groupings({ courseId })).groupings]).toEqual([[], []])

  expect(await auto({ ...teams, create: true })).toEqual(preview)
  const { groups } = await api.overview({ courseId })
  expect(groups.map(({ id: _, ...group }) => group)).toEqual(preview.map((group) => ({ ...group, groupings: ['Teams'] })))

  expect(await wrong(auto({ scheme: 'team #', count: 2, create: true }))).toEqual({ scheme: 'A group named "Team 1" exists already. Change the naming scheme.' })
  expect(await wrong(auto({ ...teams, scheme: 'Crew #', create: true }))).toHaveProperty('grouping_name')
  const elsewhere = await t.make.grouping({ name: 'Elsewhere' })
  expect(await wrong(auto({ scheme: 'Crew #', count: 2, grouping: elsewhere.id, create: true }))).toHaveProperty('grouping')
  expect(await wrong(auto({ scheme: 'Crew #', count: 2, skip_grouped: true }))).toEqual({ role: 'There is nobody to put in groups.' })
  const [grouping] = (await api.groupings({ courseId })).groupings
  await auto({ scheme: 'Crew @', count: 1, grouping: grouping?.id, create: true })
  expect((await api.groupings({ courseId })).groupings[0]?.groups).toEqual(['Crew A', 'Team 1', 'Team 2'])
})

test('a naming scheme never makes a name that is too long', async () => {
  const { auto, list } = await start()
  expect(await wrong(auto({ scheme: '@'.repeat(80), count: 27, create: true }))).toHaveProperty('scheme')
  expect(await list()).toEqual([])
  await auto({ scheme: '@'.repeat(80), count: 26, create: true })
  expect(await list()).toHaveLength(26)
})

test('separate groups limit the pages of an assistant', async () => {
  const { t, api, course, courseId, student } = await start({ group_mode: 'separate' })
  const assistant = await t.make.assistant(course, { name: 'Asta Assistant' })
  const stranger = await t.make.student(course, { name: 'Sam Stranger' })
  await t.make.student(course, { name: 'Lone Loner' })
  const red = await t.make.groupOf(course, [assistant, student], { name: 'Red team' })
  const blue = await t.make.groupOf(course, [stranger], { name: 'Blue team' })
  const labs = await t.make.grouping({ course_id: courseId, name: 'Labs' })
  for (const group of [red, blue]) await t.make.groupingGroup({ grouping_id: labs.id, group_id: group.id })

  const theirs = t.as(assistant).groups
  const pages = [await theirs.list({ courseId }), await theirs.overview({ courseId }), await theirs.groupings({ courseId })]
  for (const page of [...pages, await theirs.list({ courseId, chosen: blue.id })]) {
    expect(JSON.stringify(page)).toContain('Red team')
    expect(JSON.stringify(page)).not.toMatch(/Blue team|Sam Stranger|Lone Loner/)
  }
  expect((await theirs.overview({ courseId, group: blue.id })).groups).toEqual([])
  expect(pages.map((page) => page.course.mayManage)).toEqual([false, false, false])

  const all = await api.overview({ courseId })
  expect(all.groups.map((group) => group.name)).toEqual(['Blue team', 'Red team'])
  expect(all.without).toEqual(['Lone Loner', 'Theo Teacher'])
  expect(await api.overview({ courseId, grouping: labs.id, group: blue.id })).toMatchObject({ groups: [{ name: 'Blue team', people: ['Sam Stranger'] }], without: null })
})

test('who may look and who may change, and nothing of another course opens', async () => {
  const { t, course, courseId, teacher } = await start()
  const all = await t.everybody(course)
  const grouping = await t.make.grouping({ course_id: courseId, name: 'Labs' })
  const elsewhere = await t.make.group({ name: 'Foreign' })
  const [groupId, groupingId] = [all.group.id, grouping.id]
  const rest: Record<Exclude<Role, 'assistant'>, Outcome> = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, teacher: 'ok', manager: 'ok', administrator: 'ok' }
  const look = { ...rest, assistant: 'ok' as const }
  const change = { ...rest, assistant: 403 as const }

  await all.expectRights((api) => api.groups.list({ courseId }), look)
  await all.expectRights((api) => api.groups.groupings({ courseId }), look)
  await all.expectRights((api) => api.groups.overview({ courseId }), look)
  await all.expectRights((api) => api.groups.group({ courseId, groupId }), change)
  await all.expectRights((api, _, role) => api.groups.save({ courseId, groupId: null, form: { ...newGroup, name: `By ${role}` } }), change)
  await all.expectRights((api) => api.groups.members({ courseId, groupId }), change)
  await all.expectRights((api) => api.groups.addMembers({ courseId, groupId, people: [] }), change)
  await all.expectRights((api) => api.groups.removeMembers({ courseId, groupId, people: [] }), change)
  await all.expectRights((api) => api.groups.autoStart({ courseId }), change)
  await all.expectRights((api, _, role) => api.groups.autoCreate({ courseId, seed: 1, form: { ...newGroups, scheme: `${role} #`, count: 1, create: true } }), change)
  await all.expectRights((api) => api.groups.grouping({ courseId, groupingId }), change)
  await all.expectRights((api, _, role) => api.groups.saveGrouping({ courseId, groupingId: null, form: { ...newGrouping, name: `By ${role}` } }), change)
  await all.expectRights((api) => api.groups.chooseGroups({ courseId, groupingId, groups: [groupId] }), change)
  await all.expectRights(async (api, person, role) => {
    const file = person ? await t.http(person).upload('groups.csv', `name\nFile ${role}`) : 'x'
    return api.groups.importFile({ courseId, file })
  }, change)
  // What is gone is a 404 for the next one, so each gets their own.
  const mine = async (role: string) => ({
    groupId: (await t.make.group({ course_id: courseId, name: `Of ${role}` })).id,
    groupingId: (await t.make.grouping({ course_id: courseId, name: `Of ${role}` })).id,
  })
  await all.expectRights(async (api, _, role) => api.groups.remove({ courseId, groupId: (await mine(role)).groupId }), change)
  await all.expectRights(async (api, _, role) => api.groups.removeGrouping({ courseId, groupingId: (await mine(`${role} 2`)).groupingId }), change)

  const api = t.as(teacher).groups
  const there = { courseId, groupId: elsewhere.id }
  await refused(api.group(there), 404)
  await refused(api.save({ ...there, form: { ...newGroup, name: 'Mine now' } }), 404)
  await refused(api.remove(there), 404)
  await refused(api.members(there), 404)
  await refused(api.addMembers({ ...there, people: [teacher.id] }), 404)
  await refused(api.removeMembers({ ...there, people: [teacher.id] }), 404)
  const other = { courseId, groupingId: (await t.make.grouping()).id }
  await refused(api.grouping(other), 404)
  await refused(api.saveGrouping({ ...other, form: { ...newGrouping, name: 'Mine now' } }), 404)
  await refused(api.chooseGroups({ ...other, groups: [] }), 404)
  await refused(api.removeGrouping(other), 404)
  expect(await t.db.selectFrom('groups').select('name').where('id', '=', elsewhere.id).executeTakeFirst()).toEqual({ name: 'Foreign' })
})

test('the pages ask no question for each group or person', async () => {
  const { t, api, course, courseId } = await start()
  const fill = async (from: number) => {
    for (let i = from; i < from + 6; i++) await t.make.groupOf(course, [await t.make.student(course)], { name: `Group ${i}` })
  }
  await fill(0)
  const groupId = (await api.list({ courseId })).groups[0]?.id as number
  const asked = async () => [
    await queries(() => api.list({ courseId })),
    await queries(() => api.overview({ courseId })),
    await queries(() => api.groupings({ courseId })),
    await queries(() => api.members({ courseId, groupId })),
  ]
  const few = await asked()
  await fill(6)
  expect(await asked()).toEqual(few)
})

test('a person reads in their own data which groups they are in, but not the hidden ones', async () => {
  const { t, course, student } = await start()
  await t.make.groupOf(course, [student], { name: 'Red' })
  await t.make.groupOf(course, [student], { name: 'Needs help', visibility: 'none' })
  const { groups } = await import('../../server/modules/groups/module.ts')
  expect(await groups.ownData?.(await t.ctxOf(student), student.id)).toEqual({ groups: [{ course: course.title, group: 'Red', since: expect.any(Date) }] })
})
