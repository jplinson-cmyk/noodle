import { beforeEach, expect, test } from 'vitest'
import checklist from '../../extras/plugins/checklist/server/module.ts'
import type { Api } from '../../extras/plugins/checklist/server/router.ts'
import { type ItemRow, tables } from '../../extras/plugins/checklist/server/tables.ts'
import { checklistType } from '../../extras/plugins/checklist/server/type.ts'
import { type ChecklistSettings, emptyItem, type Item } from '../../extras/plugins/checklist/shared/checklist.ts'
import type { Activity } from '../../server/core/activities.ts'
import { addMembers, removeMembers } from '../../server/core/groups.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { eraseAccount } from '../../server/modules/accounts/erase.ts'
import { ownData } from '../../server/modules/accounts/export.ts'
import type { ActivityInput } from '../../shared/course.ts'
import { pack, unpack } from '../backups/kit.ts'
import type { Row } from '../kit/index.ts'
import { makeScene, type Scene, wrong } from '../resources/scene.ts'
import { queriesOf, withPlugin } from './plugin.ts'

withPlugin(checklist)

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

type User = Row<'users'>
type Items = Record<string, Item['kind'] | Partial<Item>>
const three: Items = { 'Bring a form': 'must', 'Read the rules': 'must', 'Say hello': 'may' }
const base = { title: 'Before you start', completion_rule: 'submitted' } as const

const apiAs = (user: User | null) => (s.t.as(user) as unknown as { checklist: ReturnType<Api['createCaller']> }).checklist
const db = () => tables(s.t.ctx)
const settings = (items: Items, who_ticks: ChecklistSettings['who_ticks'] = 'student'): ChecklistSettings => ({
  items: Object.entries(items).map(([text, more]) => ({ ...emptyItem, text, ...(typeof more === 'string' ? { kind: more } : more) })),
  who_ticks,
  removed: [],
})
const make = (items: Items = three, who: ChecklistSettings['who_ticks'] = 'student', given: Partial<ActivityInput> = {}) =>
  s.add('checklist', settings(items, who), { ...base, ...given })
const page = (given: Partial<ActivityInput> = {}) =>
  s.add(
    'page',
    { body: 'Text', image: null, image_alt: '', show_title: true, show_description: true, show_modified: true },
    { title: 'Safety rules', completion_rule: 'manual', ...given },
  )

const itemsOf = ({ id }: { id: number }): Promise<ItemRow[]> => db().selectFrom('checklist_items').selectAll().where('activity_id', '=', id).orderBy('position').execute()
const itemId = async (list: Activity, text: string) => (await itemsOf(list)).find((item) => item.text === text)?.id ?? 0
const allTicks = () => db().selectFrom('checklist_ticks').selectAll().orderBy('id').execute()
const isDone = async ({ id }: Activity, user: User) =>
  (await s.t.db.selectFrom('activity_completions').select('id').where('activity_id', '=', id).where('user_id', '=', user.id).execute()).length > 0

const show = (list: Activity, user: User) => apiAs(user).show({ activityId: list.id })
const see = (list: Activity, student: User, by: User) => apiAs(by).student({ activityId: list.id, userId: student.id })
const overview = (list: Activity, by: User, group: number | null = null) => apiAs(by).overview({ activityId: list.id, group, page: 1 })
const tick = async (list: Activity, text: string, user: User, on = true) => apiAs(user).tick({ activityId: list.id, itemId: await itemId(list, text), on })
const tickFor = async (list: Activity, text: string, student: User, by: User, on = true) =>
  apiAs(by).tickForStudent({ activityId: list.id, itemId: await itemId(list, text), userId: student.id, on })
const finish = ({ id }: Activity, user: User, done = true) => s.t.as(user).content.tick({ activityId: id, done })
const change = async (list: Activity, edit: (was: ChecklistSettings) => ChecklistSettings, by = s.teacher) => {
  const { values } = await s.t.as(by).content.editForm({ activityId: list.id })
  await s.t.as(by).content.change({ activityId: list.id, ...values, settings: edit(values.settings as ChecklistSettings) })
}
const set = (id: number, values: Record<string, unknown>) => s.t.db.updateTable('activities').set(values).where('id', '=', id).execute()

test('who may do what', async () => {
  const list = await make()
  const item = { activityId: list.id, itemId: await itemId(list, 'Bring a form') }
  const staff = { teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const none = { guest: 'login', stranger: 404 } as const
  const sees = { student: 'ok', otherStudent: 'ok', assistant: 'ok', ...staff } as const
  await s.expectRights((api) => plugin(api).show({ activityId: list.id }), { ...none, ...sees })
  await s.expectRights((api) => plugin(api).settle({ activityId: list.id }), { ...none, ...sees })
  // The assistant leads the group of `student` only.
  const reads = { ...none, student: 403, otherStudent: 403, assistant: 'ok', ...staff } as const
  await s.expectRights((api) => plugin(api).overview({ activityId: list.id, group: null, page: 1 }), reads)
  await s.expectRights((api) => plugin(api).student({ activityId: list.id, userId: s.student.id }), reads)
  await s.expectRights((api) => plugin(api).student({ activityId: list.id, userId: s.otherStudent.id }), { ...reads, assistant: 404 })
  await s.expectRights((api) => plugin(api).student({ activityId: list.id, userId: s.stranger.id }), { ...reads, assistant: 404, teacher: 404, manager: 404, administrator: 404 })
  await s.expectRights((_, person) => s.t.http(person).get(`/addons/checklist/activities/${list.id}/overview/download?format=csv`), reads)
  const edits = { ...none, student: 403, otherStudent: 403, assistant: 403, ...staff } as const
  await s.expectRights((api) => plugin(api).form({ courseId: s.course.id, activityId: null }), edits)
  await s.expectRights((api) => plugin(api).form({ courseId: s.course.id, activityId: list.id }), edits)
  // Students tick this list, so staff only read it.
  const readers = { assistant: 403, teacher: 403, manager: 403, administrator: 403 } as const
  await s.expectRights((api) => plugin(api).tick({ ...item, on: false }), { ...none, student: 'ok', otherStudent: 'ok', ...readers })
  await s.expectRights((api) => plugin(api).tickForStudent({ ...item, userId: s.student.id, on: true }), { ...none, student: 403, otherStudent: 403, ...readers })
  expect(await allTicks()).toEqual([])
})
const plugin = (api: unknown) => (api as { checklist: ReturnType<Api['createCaller']> }).checklist

test('an activity of another kind and a hidden list are not there', async () => {
  const [list, other] = [await make(), await page()]
  for (const ask of [() => show(other, s.teacher), () => overview(other, s.teacher), () => see(other, s.student, s.teacher)])
    await expect(ask()).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await set(list.id, { is_visible: false })
  for (const ask of [() => show(list, s.student), () => overview(list, s.student), () => tick(list, 'Bring a form', s.student)])
    await expect(ask()).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect((await show(list, s.teacher)).items).toHaveLength(3)
})

test('from the form to a finished list', async () => {
  const rules = await page()
  const form = await s.t.as(s.teacher).content.newForm({ courseId: s.course.id, sectionId: s.section.id, type: 'checklist' })
  expect(form.values.settings).toEqual({ items: Array(5).fill(emptyItem), who_ticks: 'student', removed: [] })
  expect(form.completion).toMatchObject({ rules: expect.arrayContaining([{ value: 'submitted', label: 'Tick everything you must do' }]) })
  expect(await apiAs(s.teacher).form({ courseId: s.course.id, activityId: null })).toEqual({ linkable: [{ id: rules.id, title: 'Safety rules', hasCompletion: true }], ticked: [] })

  await expect(make({})).rejects.toMatchObject(wrong({ 'settings.items': 'Write at least one item.' }))
  // Nothing that must be done, so nobody could finish it.
  const heading = { 'At home': { kind: 'heading', due_at: '2030-01-01T10:00' } } as const
  await expect(make({ ...heading, 'Bring cake': 'may' })).rejects.toMatchObject(wrong({ 'settings.items': expect.stringContaining('at least one item has to be a "Must do"') }))
  expect((await s.t.db.selectFrom('activities').select('type').execute()).map(({ type }) => type)).toEqual(['page'])

  const list = await make({
    ...heading,
    ' Pack your boots ': { due_at: '2030-01-01T10:00' },
    ' ': {},
    'Know the rules': { linked_activity_id: rules.id },
    'Bring cake': 'may',
  })
  expect((await itemsOf(list)).map(({ text, kind, due_at, linked_activity_id }) => [text, kind, due_at?.toISOString() ?? null, linked_activity_id])).toEqual([
    ['At home', 'heading', null, null],
    ['Pack your boots', 'must', '2030-01-01T10:00:00.000Z', null],
    ['Know the rules', 'must', null, rules.id],
    ['Bring cake', 'may', null, null],
  ])

  expect(await show(list, s.student)).toMatchObject({
    who: 'student',
    reader: 'student',
    progress: { done: 0, all: 2 },
    items: [
      { text: 'At home', box: null },
      { text: 'Pack your boots', box: false, isDone: false },
      { text: 'Know the rules', box: null, linked: { id: rules.id, title: 'Safety rules' } },
      { text: 'Bring cake', kind: 'may', box: false },
    ],
  })
  await tick(list, 'Pack your boots', s.student)
  expect(await show(list, s.student)).toMatchObject({ progress: { done: 1, all: 2 }, items: [{}, { isDone: true, box: true, byStudent: expect.any(Date) }, {}, {}] })
  expect(await isDone(list, s.student)).toBe(false)
  await finish(rules, s.student)
  expect((await show(list, s.student)).progress).toEqual({ done: 2, all: 2 })
  expect(await isDone(list, s.student)).toBe(true)
  expect(await isDone(list, s.otherStudent)).toBe(false)

  // And off again.
  await tick(list, 'Pack your boots', s.student, false)
  expect((await show(list, s.student)).progress).toEqual({ done: 1, all: 2 })
  expect(await isDone(list, s.student)).toBe(false)
  expect(await allTicks()).toEqual([])
})

test('the form refuses what is wrong', async () => {
  const list = await make()
  const elsewhere = await s.t.make.page({ course_id: (await s.t.make.course()).id, completion_rule: 'manual' })
  const [foreign] = await itemsOf(await make({ 'Not yours': 'must' }))
  const with0 = (more: object) => change(list, (was) => ({ ...was, items: was.items.map((item, i) => (i === 0 ? { ...item, ...more } : item)) as Item[] }))
  await expect(with0({ kind: 'nonsense' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(with0({ text: 'x'.repeat(501) })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(with0({ due_at: 'soon' })).rejects.toMatchObject(wrong({ 'settings.items.0.due_at': expect.any(String) }))
  await expect(change(list, (was) => ({ ...was, who_ticks: 'nobody' as 'both' }))).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(change(list, (was) => ({ ...was, items: Array(101).fill(emptyItem) }))).rejects.toMatchObject({ code: 'BAD_REQUEST' })

  // A link to another course or to the list itself, and the id of an item elsewhere.
  await change(list, ({ items: [one, two, ...others], ...was }) => ({
    ...was,
    items: [
      { ...one, linked_activity_id: elsewhere.id },
      { ...two, linked_activity_id: list.id },
      ...others.slice(0, 1),
      { ...emptyItem, id: foreign?.id ?? 0, text: 'Taken over' },
    ] as Item[],
  }))
  const items = await itemsOf(list)
  expect(items.map((item) => item.text)).toEqual(['Bring a form', 'Read the rules', 'Say hello', 'Taken over'])
  expect(items.every((item) => item.linked_activity_id === null && item.id !== foreign?.id)).toBe(true)
  expect(await db().selectFrom('checklist_items').select('text').where('id', '=', Number(foreign?.id)).execute()).toEqual([{ text: 'Not yours' }])
})

test('a full list can be saved again', async () => {
  const list = await make(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`Thing ${i}`, 'must' as const])))
  await change(list, (was) => {
    expect(was.items).toHaveLength(100)
    return was
  })
  expect(await itemsOf(list)).toHaveLength(100)
})

test('a ticked item is only taken out after a warning', async () => {
  const list = await make()
  await tick(list, 'Bring a form', s.student)
  const [id, second] = [await itemId(list, 'Bring a form'), await itemId(list, 'Read the rules')]
  expect((await apiAs(s.teacher).form({ courseId: s.course.id, activityId: list.id })).ticked).toEqual([{ id, text: 'Bring a form', count: 1 }])

  const without = (gone: number[], removed: number[], more: Partial<Item> = {}) =>
    change(list, (was) => ({ ...was, removed, items: was.items.filter((item) => !gone.includes(item.id ?? 0)).map((item, i) => (i === 0 ? { ...item, ...more } : item)) }))
  const warning = wrong({ 'settings.removed': expect.stringContaining('Nothing is saved yet') })
  await expect(without([id], [])).rejects.toMatchObject(warning)
  expect([await itemsOf(list), await allTicks()].map((rows) => rows.length)).toEqual([3, 1])

  // Another item was ticked in the meantime, and that one needs its own yes.
  await tick(list, 'Read the rules', s.student)
  await expect(without([id, second], [id], { kind: 'must' })).rejects.toMatchObject(warning)
  await without([id, second], [id, second], { kind: 'must' })
  expect((await itemsOf(list)).map((item) => item.text)).toEqual(['Say hello'])
  expect(await allTicks()).toEqual([])
})

test('changed items change who is done', async () => {
  const list = await make({ 'Bring a form': 'must' })
  await tick(list, 'Bring a form', s.student)
  expect(await isDone(list, s.student)).toBe(true)
  const more = (kind: Item['kind']) => (was: ChecklistSettings) => ({ ...was, items: [...was.items.slice(0, 1), { ...(was.items[1] ?? emptyItem), text: 'One more', kind }] })
  await change(list, more('must'))
  expect(await isDone(list, s.student)).toBe(false)
  await change(list, more('may'))
  expect([await isDone(list, s.student), await isDone(list, s.otherStudent)]).toEqual([true, false])
  await change(list, (was) => ({ ...was, who_ticks: 'teacher' }))
  expect(await isDone(list, s.student)).toBe(false)
})

test('what staff set by hand stays', async () => {
  const list = await make({ 'Bring a form': 'must' })
  const by = { activity_id: list.id, set_by: s.teacher.id }
  await s.t.make.activityCompletion({ ...by, user_id: s.student.id })
  await change(list, (was) => was)
  await apiAs(s.student).settle({ activityId: list.id })
  expect(await isDone(list, s.student)).toBe(true)
})

test('the teacher ticks', async () => {
  const list = await make(three, 'teacher')
  expect((await show(list, s.student)).items.map((item) => item.box)).toEqual([null, null, null])
  await expect(tick(list, 'Bring a form', s.student)).rejects.toMatchObject({ code: 'FORBIDDEN' })

  await tickFor(list, 'Bring a form', s.student, s.teacher)
  expect(await see(list, s.student, s.teacher)).toMatchObject({
    name: s.student.name,
    progress: { done: 1, all: 2 },
    items: [{ box: true, byTeacher: { name: s.teacher.name } }, { box: false }, {}],
  })
  // Somebody else ticks the same: the first tick stays.
  await tickFor(list, 'Bring a form', s.student, s.assistant)
  await tickFor(list, 'Read the rules', s.student, s.assistant)
  expect((await allTicks()).map((row) => row.teacher_id)).toEqual([s.teacher.id, s.assistant.id])
  expect(await isDone(list, s.student)).toBe(true)
  const seen = await show(list, s.student)
  expect(seen.progress).toEqual({ done: 2, all: 2 })
  expect(JSON.stringify(seen)).not.toContain(s.teacher.name)

  await tickFor(list, 'Read the rules', s.student, s.teacher, false)
  expect(await isDone(list, s.student)).toBe(false)
  expect(await allTicks()).toHaveLength(1)
})

test('both tick and the teacher counts', async () => {
  const list = await make({ 'Bring a form': 'must' }, 'both')
  await tick(list, 'Bring a form', s.student)
  expect(await show(list, s.student)).toMatchObject({ progress: { done: 0, all: 1 }, items: [{ box: true, isDone: false, byStudent: expect.any(Date) }] })
  expect(await isDone(list, s.student)).toBe(false)
  expect((await overview(list, s.teacher)).students.find((one) => one.id === s.student.id)).toMatchObject({ progress: { done: 0, all: 1 }, byStudent: { done: 1, all: 1 } })

  await tickFor(list, 'Bring a form', s.student, s.teacher)
  expect(await isDone(list, s.student)).toBe(true)
  // The student takes back only their own tick.
  await tick(list, 'Bring a form', s.student, false)
  expect(await show(list, s.student)).toMatchObject({ progress: { done: 1, all: 1 }, items: [{ box: false, isDone: true, byStudent: null }] })
  expect(await isDone(list, s.student)).toBe(true)
  expect(await allTicks()).toMatchObject([{ by_student: null, teacher_id: s.teacher.id }])
})

test('a student ticks nothing else', async () => {
  const rules = await page()
  const list = await make({ 'At home': 'heading', 'Bring a form': 'must', 'Know the rules': { linked_activity_id: rules.id } })
  const other = await make({ Elsewhere: 'must' })
  await expect(tick(list, 'At home', s.student)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await expect(tick(list, 'Know the rules', s.student)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(apiAs(s.student).tick({ activityId: list.id, itemId: await itemId(other, 'Elsewhere'), on: true })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  expect(await allTicks()).toEqual([])
})

test('nobody ticks after closing or in a course that ended', async () => {
  const list = await make()
  const boxes = async () => (await show(list, s.student)).items.map((item) => item.box)
  expect(await boxes()).toEqual([false, false, false])
  const past = new Date(Date.now() - 60_000)
  await set(list.id, { closes_at: past })
  await expect(tick(list, 'Bring a form', s.student)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(await boxes()).toEqual([null, null, null])

  await set(list.id, { closes_at: null })
  await s.t.db.updateTable('courses').set({ ends_at: past }).where('id', '=', s.course.id).execute()
  await expect(tick(list, 'Bring a form', s.student)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(await boxes()).toEqual([null, null, null])
  expect(await allTicks()).toEqual([])
})

test('the same tick twice, or two at one moment', async () => {
  const list = await make()
  await s.t.at('2030-01-01 10:00:00')
  await tick(list, 'Bring a form', s.student)
  await s.t.at('2030-01-01 10:05:00')
  await tick(list, 'Bring a form', s.student)
  expect((await allTicks()).map((row) => row.by_student?.toISOString())).toEqual(['2030-01-01T10:00:00.000Z'])

  await Promise.all(['Bring a form', 'Read the rules', 'Read the rules'].map((text) => tick(list, text, s.otherStudent)))
  expect(await allTicks()).toHaveLength(3)
  expect(await isDone(list, s.otherStudent)).toBe(true)
})

test('a linked item follows its activity', async () => {
  const rules = await page()
  const link = (id: number) => ({ linked_activity_id: id })
  const list = await make({ 'Know the rules': link(rules.id), 'Know them well': link(rules.id) })
  const next = await make({ 'Do the first list': link(list.id) })
  await finish(rules, s.student)
  expect([await isDone(list, s.student), await isDone(next, s.student)]).toEqual([true, true])

  // Taking it back sets off nothing, so the list notices when its student opens it.
  await finish(rules, s.student, false)
  expect(await show(list, s.student)).toMatchObject({ progress: { done: 0, all: 2 }, isOutOfLine: true })
  await apiAs(s.student).settle({ activityId: list.id })
  expect(await isDone(list, s.student)).toBe(false)
  expect(await show(list, s.student)).toMatchObject({ isOutOfLine: false })

  // Without completion the activity can never tick the item, so people do. The same when it is deleted.
  await set(rules.id, { completion_rule: 'none' })
  await tick(list, 'Know the rules', s.student)
  expect((await show(list, s.student)).progress).toEqual({ done: 1, all: 2 })
  await set(rules.id, { completion_rule: 'manual', deleted_at: new Date() })
  await tick(list, 'Know them well', s.student)
  expect((await show(list, s.student)).progress).toEqual({ done: 2, all: 2 })
  expect(await isDone(list, s.student)).toBe(true)
})

test('the name of a hidden activity stays out', async () => {
  const exam = await page({ title: 'Surprise exam' })
  await set(exam.id, { is_visible: false })
  const list = await make({ 'Be ready': { linked_activity_id: exam.id } })
  const seen = await show(list, s.student)
  expect(seen.items).toMatchObject([{ isLinked: true, linked: null }])
  expect(JSON.stringify(seen)).not.toContain('Surprise exam')
  expect((await show(list, s.teacher)).items).toMatchObject([{ linked: { title: 'Surprise exam' } }])
})

test('an item past its date', async () => {
  const items = { Early: { due_at: '2020-01-01T10:00' }, Late: { due_at: '2090-01-01T10:00' } }
  const late = async (list: Activity) => (await show(list, s.student)).items.map((item) => item.isLate)
  const list = await make(items)
  expect(await late(list)).toEqual([true, false])
  await tick(list, 'Early', s.student)
  expect(await late(list)).toEqual([false, false])
  // Whoever ticked in time is not told off while the teacher still has to look.
  const both = await make(items, 'both')
  await tick(both, 'Early', s.student)
  expect(await late(both)).toEqual([false, false])
})

test('the overview and its file follow the groups', async () => {
  const list = await make()
  await tick(list, 'Bring a form', s.otherStudent)
  const names = async (by: User, group: number | null = null) => (await overview(list, by, group)).students.map((one) => one.name)
  const file = async (by: User, query: string) => s.t.http(by).get(`/addons/checklist/activities/${list.id}/overview/download?${query}`)
  const [mine, theirs] = [s.student, s.otherStudent]

  expect(await names(s.teacher)).toEqual([theirs.name, mine.name])
  expect(await names(s.teacher, s.otherGroup.id)).toEqual([theirs.name])
  expect(await names(s.assistant)).toEqual([mine.name])
  expect(await names(s.assistant, s.otherGroup.id)).toEqual([mine.name])
  expect((await file(s.assistant, 'format=csv')).body).not.toContain(theirs.email)
  expect((await file(s.assistant, `format=csv&group=${s.otherGroup.id}`)).body).not.toContain(theirs.email)

  const { body, statusCode } = await file(s.teacher, `format=csv&group=${s.otherGroup.id}`)
  expect(statusCode).toBe(200)
  expect(body).toContain(
    'Name,Email,Done,Out of,1. Bring a form,2. Read the rules,3. Say hello'.replace(/([^,]* [^,]*)/g, (cell) => (body.includes(`"${cell}"`) ? `"${cell}"` : cell)),
  )
  expect(body).toContain(`${theirs.email},1,2,`)
  expect(body).not.toContain(mine.email)
  expect((await file(s.teacher, 'format=xlsx')).headers['content-type']).toContain('spreadsheetml')
  expect((await file(s.teacher, 'format=json')).statusCode).toBe(404)
  const events = await s.t.db.selectFrom('audit_events').select(['name', 'user_id']).where('name', '=', 'checklist.students.downloaded').execute()
  expect(events.map((event) => event.user_id)).toEqual([s.assistant.id, s.assistant.id, s.teacher.id, s.teacher.id].slice(0, events.length))
  expect(events.length).toBeGreaterThanOrEqual(3)

  // Every request asks again, so an assistant who left the group ticks nothing any more.
  await change(list, (was) => ({ ...was, who_ticks: 'teacher' }))
  await removeMembers(s.t.ctx, s.group, [s.assistant.id])
  await expect(tickFor(list, 'Bring a form', mine, s.assistant)).rejects.toMatchObject({ code: 'NOT_FOUND' })
})

test('a class and a long list cost no more questions than one student and one item', async () => {
  const rules = await page()
  const link = { linked_activity_id: rules.id }
  const list = await make({ 'Bring a form': 'must', 'Know the rules': link })
  const long = await make({ ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`Thing ${i}`, 'must' as const])), 'Know the rules': link })
  const look = () => queriesOf(() => overview(list, s.teacher))
  const done = () => queriesOf(async () => checklistType.submitters?.(s.t.ctx, list))
  await look()
  const [one, oneDone, short] = [await look(), await done(), await queriesOf(() => show(list, s.student))]
  expect(one).toBeGreaterThan(5)
  for (let i = 0; i < 12; i++) {
    const student = await s.t.make.student(s.course)
    await finish(rules, student)
    await tick(list, 'Bring a form', student)
  }
  expect(await look()).toBeLessThanOrEqual(one)
  expect(await done()).toBe(oneDone)
  expect(await checklistType.submitters?.(s.t.ctx, list)).toHaveLength(12)
  expect(await queriesOf(() => show(long, s.student))).toBe(short)
})

test('the copy of own data and erasing', async () => {
  const list = await make(three, 'both')
  await tick(list, 'Bring a form', s.student)
  await tick(list, 'Read the rules', s.otherStudent)
  await tickFor(list, 'Bring a form', s.student, s.teacher)
  const own = async ({ id }: User) => (await ownData(s.t.ctx, id)).checklists
  expect(await own(s.student)).toEqual([{ checklist: 'Before you start', items: [{ item: 'Bring a form', ticked_by_you: expect.any(Date), ticked_by_teacher: expect.any(Date) }] }])
  expect(await own(s.teacher)).toEqual([])

  await eraseAccount(s.t.ctx, s.student.id)
  expect((await allTicks()).map((row) => row.user_id)).toEqual([s.otherStudent.id])
})

test('a backup brings the list back', async () => {
  // After the list in the course, so the link points at a row that comes later in the file too.
  const [rules, first] = [await page(), await make({ 'Bring a form': { due_at: '2030-01-01T10:00' } }, 'both')]
  await change(first, (was) => ({ ...was, items: [...was.items.slice(0, 1), { ...emptyItem, text: 'Know the rules', linked_activity_id: rules.id }] }))
  await tick(first, 'Bring a form', s.student)
  await tickFor(first, 'Bring a form', s.student, s.teacher)
  await finish(rules, s.student)

  for (const people of [false, true]) {
    const { copy, notes } = await unpack(s.t, await pack(s.t, s.course, { people }), s.administrator, people)
    const activities = await s.t.db.selectFrom('activities').selectAll().where('course_id', '=', copy.id).execute()
    const [list, page] = ['checklist', 'page'].map((type) => activities.find((one) => one.type === type)) as [Activity, Activity]
    expect(notes.check).toEqual([])
    expect((await itemsOf(list)).map(({ text, due_at, linked_activity_id }) => [text, due_at?.toISOString() ?? null, linked_activity_id])).toEqual([
      ['Bring a form', '2030-01-01T10:00:00.000Z', null],
      ['Know the rules', null, page.id],
    ])
    expect((await db().selectFrom('checklist_lists').select('who_ticks').where('activity_id', '=', list.id).execute())[0]).toEqual({ who_ticks: 'both' })
    const ids = (await itemsOf(list)).map((item) => item.id)
    expect((await allTicks()).filter((row) => ids.includes(row.checklist_item_id)).map((row) => [row.user_id, row.teacher_id])).toEqual(
      people ? [[s.student.id, s.teacher.id]] : [],
    )
    expect(await isDone(list, s.student)).toBe(people)
  }
})

test('copies in this course and in another one', async () => {
  const rules = await page()
  const list = await make({ 'Bring a form': { due_at: '2030-01-01T10:00' }, 'Know the rules': { linked_activity_id: rules.id } }, 'teacher')
  await tickFor(list, 'Bring a form', s.student, s.teacher)
  const ctx = await s.t.ctxOf(s.administrator)
  const elsewhere = await s.t.make.section({ course_id: (await s.t.make.course()).id })
  for (const [copy, link] of [
    [await duplicateActivity(ctx, list), rules.id],
    [await duplicateActivity(ctx, list, elsewhere), null],
  ] as const) {
    expect((await itemsOf(copy)).map(({ text, due_at, linked_activity_id }) => [text, due_at?.toISOString() ?? null, linked_activity_id])).toEqual([
      ['Bring a form', '2030-01-01T10:00:00.000Z', null],
      ['Know the rules', null, link],
    ])
    expect((await show(copy, s.administrator)).who).toBe('teacher')
  }
  expect([await itemsOf(list), await allTicks()].map((rows) => rows.length)).toEqual([2, 1])
})

test('resetting the course empties the list', async () => {
  const list = await make({ 'Bring a form': 'must' })
  await tick(list, 'Bring a form', s.student)
  const courses = s.t.as(s.teacher).courses
  const { types } = await courses.resetForm({ courseId: s.course.id })
  expect(types).toContainEqual({ value: 'checklist', label: 'Checklist' })
  await courses.reset({
    courseId: s.course.id,
    confirmation: s.course.code,
    choices: { starts_at: null, ends_at: null, events: false, parts: [], types: ['checklist'], roles: [] },
  })
  expect([await allTicks(), await itemsOf(list)].map((rows) => rows.length)).toEqual([0, 1])
})

test('an activity without a list opens everywhere', async () => {
  // As it comes back from "Deleted items" after the plugin was removed with its data.
  const list = await s.t.make.activity({ course_id: s.course.id, section_id: s.section.id, type: 'checklist', completion_rule: 'submitted' })
  expect(await show(list, s.student)).toMatchObject({ items: [], canChange: false })
  expect(await show(list, s.teacher)).toMatchObject({ items: [], canChange: true })
  expect((await s.t.as(s.teacher).content.editForm({ activityId: list.id })).values.settings).toMatchObject({ items: [emptyItem, emptyItem] })
  expect(await overview(list, s.teacher)).toMatchObject({ isEmpty: true })
  expect(await see(list, s.student, s.teacher)).toMatchObject({ items: [] })
  expect(await checklistType.submitters?.(s.t.ctx, list)).toEqual([])
  expect((await duplicateActivity(await s.t.ctxOf(s.teacher), list)).type).toBe('checklist')
  const { notes } = await unpack(s.t, await pack(s.t, s.course), s.administrator)
  expect(notes.check).toEqual([])
})

test('a new member of the group is seen by its assistant', async () => {
  const list = await make()
  const newcomer = await s.t.make.student(s.course)
  await expect(see(list, newcomer, s.assistant)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  await addMembers(s.t.ctx, s.group, [newcomer.id])
  expect(await see(list, newcomer, s.assistant)).toMatchObject({ name: newcomer.name })
})

test('dates are in the time zone of the teacher', async () => {
  await s.t.db.updateTable('users').set({ timezone: 'Pacific/Auckland' }).where('id', '=', s.teacher.id).execute()
  const list = await make({ 'Bring a form': { due_at: '2030-06-01T10:00' } })
  expect((await itemsOf(list))[0]?.due_at?.toISOString()).toBe('2030-05-31T22:00:00.000Z')
  await change(list, (was) => {
    expect(was.items[0]?.due_at).toBe('2030-06-01T10:00')
    return was
  })
  expect((await itemsOf(list))[0]?.due_at?.toISOString()).toBe('2030-05-31T22:00:00.000Z')
})
