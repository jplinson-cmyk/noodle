import { beforeEach, describe, expect, test } from 'vitest'
import { activityTypes } from '../../server/core/activities.ts'
import { files } from '../../server/core/files.ts'
import { ownData } from '../../server/modules/records/own-data.ts'
import { type FieldInput, type FieldType, mostFields, newDatabase } from '../../shared/records.ts'
import { readyPresets } from '../../shared/records-presets.ts'
import { gone, key, makeScene, refused, refusedInput, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const newField = (type: FieldType, name: string, choices: string[] | null = null): FieldInput => ({ type, name, description: null, is_required: false, choices }) as FieldInput
const fieldsOf = async (activity: { id: number }) => (await s.t.as(s.teacher).records.fields({ activityId: activity.id })).fields

describe('settings', () => {
  const create = (settings: object) =>
    s.t.as(s.teacher).content.create({
      ...{ courseId: s.course.id, type: 'database', title: 'Birds', section_id: s.section.id, completion_rule: 'submitted' },
      ...{ intro: null, grouping_id: null, opens_at: null, due_at: null, closes_at: null, expected_completion_at: null },
      settings: { ...newDatabase, ...settings },
    })

  test('are saved and read back in the time zone of the teacher', async () => {
    await s.t.db.updateTable('users').set({ timezone: 'Europe/Amsterdam' }).where('id', '=', s.teacher.id).execute()
    const settings = {
      ...{ needs_approval: true, edit_approved: true, allows_comments: true, entries_to_complete: 2, entries_to_view: 1, max_entries: 5 },
      ...{ read_only_from: '2026-05-01T09:00', read_only_until: '2026-05-08T09:00' },
    }
    const activity = await create(settings)
    const set = await s.t.db.selectFrom('record_sets').selectAll().where('activity_id', '=', activity.id).executeTakeFirstOrThrow()
    expect(set).toMatchObject({ needs_approval: true, max_entries: 5, read_only_from: new Date('2026-05-01T07:00Z'), sort_by: 'added', sort_descending: false })
    expect(await s.settings(activity)).toEqual(settings)
  })

  test('that cannot work are refused', async () => {
    await expect(create({ read_only_from: '2026-05-08T09:00', read_only_until: '2026-05-01T09:00' })).rejects.toMatchObject(
      wrong({ 'settings.read_only_until': 'The end must be after the start.' }),
    )
    await expect(create({ max_entries: 2, entries_to_view: 3 })).rejects.toMatchObject(
      wrong({ 'settings.max_entries': 'Students could never add enough entries. Allow at least as many as you ask for.' }),
    )
    await expect(create({ entries_to_complete: 1001 })).rejects.toMatchObject(wrong({ 'settings.entries_to_complete': 'Enter a whole number from 0 to 1000.' }))
    await expect(create({ read_only_from: 'soon' })).rejects.toMatchObject(wrong({ 'settings.read_only_from': 'This is not a date.' }))
  })
})

describe('fields', () => {
  test('a teacher adds, changes, moves and deletes them', async () => {
    const birds = await s.database({ list_template: 'See [[title]] and [[Title]]s' })
    const teacher = s.t.as(s.teacher).records
    const save = (field: FieldInput, fieldId: number | null = null) => teacher.saveField({ activityId: birds.id, fieldId, field })

    await save({ ...newField('text', ' Title '), is_required: true, description: '' })
    await expect(save(newField('menu', 'title', ['Wood']))).rejects.toMatchObject(wrong({ 'field.name': 'Another field already has this name.' }))
    await save(newField('menu', 'Place', ['Wood', '', ' Lake ']))
    const wrongChoices = (choices: string[], message: string) => expect(save(newField('radio', 'Sure', choices))).rejects.toMatchObject(refusedInput(message))
    await wrongChoices([], 'Write at least one choice.')
    await wrongChoices(['Yes', 'yes'], 'Write each choice only once.')
    await wrongChoices(['a|b'], 'Each choice needs 1 to 200 characters and cannot contain the | sign.')
    await expect(save(newField('text', 'a [b]'))).rejects.toMatchObject(refusedInput('A field name cannot contain square brackets.'))
    await expect(save(newField('secret' as FieldType, 'x'))).rejects.toMatchObject({ code: 'BAD_REQUEST' })

    const [title, place] = await fieldsOf(birds)
    expect([title, place]).toMatchObject([
      { name: 'Title', is_required: true, description: null, choices: null },
      { name: 'Place', choices: ['Wood', 'Lake'] },
    ])
    const [titleId, placeId] = [title?.id as number, place?.id as number]

    await save(newField('text', 'Heading'), titleId)
    expect((await teacher.templates({ activityId: birds.id })).templates.list_template).toBe('See [[Heading]] and [[Heading]]s')
    await expect(save(newField('number', 'Heading'), titleId)).rejects.toMatchObject(refused)

    const names = async () => (await fieldsOf(birds)).map((field) => field.name)
    await teacher.moveField({ activityId: birds.id, fieldId: placeId, by: -1 })
    expect(await names()).toEqual(['Place', 'Heading'])
    // At an end nothing happens.
    await teacher.moveField({ activityId: birds.id, fieldId: placeId, by: -1 })
    await teacher.moveField({ activityId: birds.id, fieldId: titleId, by: 1 })
    expect(await names()).toEqual(['Place', 'Heading'])

    await teacher.saveSorting({ activityId: birds.id, sort_by: String(placeId), sort_descending: true })
    expect(await s.list(s.student, birds)).toMatchObject({ sort: String(placeId), dir: 'desc' })
    await teacher.removeField({ activityId: birds.id, fieldId: placeId })
    expect((await teacher.fields({ activityId: birds.id })).sorting).toEqual({ sort_by: 'added', sort_descending: true })
    await expect(teacher.saveSorting({ activityId: birds.id, sort_by: String(placeId), sort_descending: true })).rejects.toMatchObject({ code: 'BAD_REQUEST' })

    // A name is free again once its field is gone.
    await save(newField('text', 'Place'))
    const foreign = await s.field(await s.database(), 'Foreign')
    await expect(save(newField('text', 'Mine'), foreign.id)).rejects.toMatchObject(gone)
    await expect(teacher.removeField({ activityId: birds.id, fieldId: foreign.id })).rejects.toMatchObject(gone)
    await expect(teacher.moveField({ activityId: birds.id, fieldId: foreign.id, by: 1 })).rejects.toMatchObject(gone)
  })

  test('fifty are the most, also from a preset', async () => {
    const birds = await s.database()
    for (let i = 1; i < mostFields; i++) await s.field(birds, `Field ${i}`)
    const teacher = s.t.as(s.teacher).records
    await expect(teacher.usePreset({ activityId: birds.id, preset: 'gallery' })).rejects.toMatchObject(wrong({ preset: 'A database can have at most 50 fields.' }))
    const clicks = await Promise.allSettled(['One', 'Two'].map((name) => teacher.saveField({ activityId: birds.id, fieldId: null, field: newField('text', name) })))
    expect(clicks.map((one) => one.status).toSorted()).toEqual(['fulfilled', 'rejected'])
  })

  test('the answers of a deleted field are shown nowhere', async () => {
    const birds = await s.database()
    const [name, secret] = [await s.field(birds, 'Name'), await s.field(birds, 'Secret')]
    await s.add(s.student, birds, { [key(name)]: 'Wren', [key(secret)]: 'hidden' })
    await s.t.as(s.teacher).records.removeField({ activityId: birds.id, fieldId: secret.id })
    expect((await s.single(s.teacher, birds)).entry?.answers).toEqual({ [key(name)]: 'Wren' })
    expect((await s.list(s.teacher, birds, { search: 'hidden' })).total).toBe(0)
  })
})

test('layouts are kept as they are written, and an empty one means none', async () => {
  const birds = await s.database()
  const teacher = s.t.as(s.teacher).records
  await teacher.saveTemplates({ activityId: birds.id, list_template: '## [[Name]]', single_template: '  ' })
  expect(await teacher.templates({ activityId: birds.id })).toMatchObject({ templates: { list_template: '## [[Name]]', single_template: null }, sample: null })
  expect((await s.list(s.student, birds)).template).toBe('## [[Name]]')
  await expect(teacher.saveTemplates({ activityId: birds.id, list_template: 'x'.repeat(20_001), single_template: null })).rejects.toMatchObject(
    refusedInput('Use at most 20000 characters.'),
  )
})

describe('presets', () => {
  const use = async (activity: { id: number }, content: string, name = 'preset.json') =>
    s.t.as(s.teacher).records.usePresetFile({ activityId: activity.id, preset: await s.t.http(s.teacher).upload(name, content) })
  const file = (content: object) => JSON.stringify({ format: 'noodle-database-1', ...content })

  test('add fields and travel between databases', async () => {
    const teacher = s.t.as(s.teacher).records
    for (const [preset, { fields }] of Object.entries(readyPresets)) {
      expect(await teacher.usePreset({ activityId: (await s.database()).id, preset: preset as keyof typeof readyPresets })).toBe(fields.length)
    }
    const from = await s.database()
    await s.field(from, 'title')
    expect(await teacher.usePreset({ activityId: from.id, preset: 'gallery' })).toBe(2)
    expect(await teacher.usePreset({ activityId: from.id, preset: 'gallery' })).toBe(0)
    expect(await teacher.presets({ activityId: from.id })).toEqual({ hasFields: true, hasTemplates: false })
    const names = ['title', 'Picture', 'About this picture']
    expect((await fieldsOf(from)).map((field) => field.name)).toEqual(names)
    await s.set(from, { single_template: '# [[title]]' })
    expect(await teacher.presets({ activityId: from.id })).toEqual({ hasFields: true, hasTemplates: true })

    const saved = await s.t.http(s.teacher).get(`/activities/${from.id}/database/presets/download`)
    expect(saved.headers['content-disposition']).toContain('birds-preset.json')
    const to = await s.database({ list_template: 'Mine' })
    expect(await use(to, saved.body)).toBe(3)
    expect((await fieldsOf(to)).map((field) => field.name)).toEqual(names)
    expect((await teacher.templates({ activityId: to.id })).templates).toEqual({ list_template: 'Mine', single_template: '# [[title]]' })
  })

  test('another file is refused, and a zero byte does not come in', async () => {
    const birds = await s.database()
    const notOurs = wrong({ preset: 'This is not a preset file saved from a Noodle Database.' })
    await expect(use(birds, 'not json')).rejects.toMatchObject(notOurs)
    await expect(use(birds, '{"fields":[]}')).rejects.toMatchObject(notOurs)
    await expect(use(birds, 'null')).rejects.toMatchObject(notOurs)
    await expect(use(birds, file({ fields: [{ type: 'evil', name: 'x' }] }))).rejects.toMatchObject(
      wrong({ preset: 'The preset cannot be used: A field has a type that Noodle does not know.' }),
    )
    await expect(use(birds, file({ fields: [{ type: 'menu', name: 'x', choices: [['a']] }] }))).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    await expect(use(birds, file({}))).rejects.toMatchObject(wrong({ preset: 'The preset cannot be used: It has no fields.' }))
    await expect(use(birds, file({ fields: [{ type: 'text', name: 'x' }] }), 'preset.txt')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(await fieldsOf(birds)).toEqual([])

    await use(birds, '{"format":"noodle-database-1","fields":[{"type":"text","name":"Ab\\u0000cd"},{"type":"date","name":"abcd"}]}')
    expect((await fieldsOf(birds)).map((field) => field.name)).toEqual(['Abcd'])
  })
})

test('a copy has the fields but no entries, and a reset deletes what people did', async () => {
  const type = activityTypes().get('database') as NonNullable<ReturnType<ReturnType<typeof activityTypes>['get']>>
  const birds = await s.database({ needs_approval: true, allows_comments: true, list_template: '[[Name]]' })
  const [name, sheet] = [await s.field(birds, 'Name'), await s.field(birds, 'Sheet', 'file')]
  await s.field(birds, 'Old', 'text', { deleted_at: new Date() })
  await s.set(birds, { sort_by: String(name.id) })
  const id = await s.add(s.student, birds, { [key(name)]: 'Wren', [key(sheet)]: await s.upload(s.student, 'a.txt', 'a') })
  await s.t.as(s.teacher).records.comment({ activityId: birds.id, id, body: 'Good' })
  await s.t.as(s.other).records.remove({ activityId: birds.id, ids: [await s.add(s.other, birds)] })

  const copy = await s.t.make.activity({ course_id: s.course.id, type: 'database' })
  await type.duplicate(await s.t.ctxOf(s.teacher), birds, copy)
  const fields = await fieldsOf(copy)
  expect(fields.map((field) => field.name)).toEqual(['Name', 'Sheet'])
  const set = await s.t.db.selectFrom('record_sets').selectAll().where('activity_id', '=', copy.id).executeTakeFirstOrThrow()
  expect(set).toMatchObject({ needs_approval: true, list_template: '[[Name]]', sort_by: String(fields[0]?.id) })
  expect((await s.list(s.teacher, copy)).total).toBe(0)

  expect(await type.submitters(s.t.ctx, birds)).toEqual([s.student.id])
  await type.reset(s.t.ctx, birds)
  for (const table of ['records', 'record_values', 'record_comments'] as const) expect(await s.t.db.selectFrom(table).select('id').execute()).toEqual([])
  expect(await files.of(s.t.ctx, 'record', id)).toEqual([])
  expect(await fieldsOf(birds)).toHaveLength(2)
})

test('the copy of the own data has entries and comments, of nobody else', async () => {
  const birds = await s.database({ allows_comments: true })
  const [name, colours] = [await s.field(birds, 'Name'), await s.field(birds, 'Colours', 'checkbox', { choices: ['Red', 'Blue'] })]
  const id = await s.add(s.student, birds, { [key(name)]: 'Wren', [key(colours)]: ['Blue', 'Red'] })
  await s.add(s.other, birds, { [key(name)]: 'Owl' })
  await s.t.as(s.student).records.comment({ activityId: birds.id, id, body: 'Mine' })
  expect(await ownData(await s.t.ctxOf(s.student), s.student.id)).toEqual({
    database_entries: [
      {
        database: 'Birds',
        written_at: expect.any(Date),
        values: [
          { field: 'Name', value: 'Wren' },
          { field: 'Colours', value: 'Red | Blue' },
        ],
      },
    ],
    database_comments: [{ created_at: expect.any(Date), body: 'Mine' }],
  })
})
