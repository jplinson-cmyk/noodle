import { beforeEach, describe, expect, test } from 'vitest'
import { deleteGroup } from '../../server/core/groups.ts'
import { newDatabase } from '../../shared/records.ts'
import { gone, key, makeScene, png, refused, refusedInput, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

describe('the entry form', () => {
  test('every type of field is stored in one way, and classmates see it', async () => {
    const birds = await s.database()
    const name = await s.field(birds, 'Name', 'text', { is_required: true })
    const notes = await s.field(birds, 'Notes', 'textarea')
    const weight = await s.field(birds, 'Weight', 'number')
    const day = await s.field(birds, 'Seen on', 'date')
    const place = await s.field(birds, 'Place', 'menu', { choices: ['Wood', 'Lake'] })
    const sure = await s.field(birds, 'Sure', 'radio', { choices: ['Yes', 'No'] })
    const colours = await s.field(birds, 'Colours', 'multiselect', { choices: ['Red', 'Blue', 'Green'] })
    const sounds = await s.field(birds, 'Sounds', 'checkbox', { choices: ['Song', 'Call'] })
    const more = await s.field(birds, 'More', 'url')
    const where = await s.field(birds, 'Where', 'location')
    const photo = await s.field(birds, 'Photo', 'picture', { is_required: true })
    const sheet = await s.field(birds, 'Sheet', 'file')

    const answers = {
      [key(name)]: ' Robin <b> ',
      [key(notes)]: 'Sings **loudly**',
      [key(weight)]: '007.50',
      [key(day)]: '2026-03-31',
      [key(place)]: 'Lake',
      [key(sure)]: 'Yes',
      [key(colours)]: ['Green', 'Red'],
      [key(sounds)]: ['Song'],
      [key(more)]: 'https://example.org/robin',
      [key(where)]: '51.50,-0.12',
    }
    await expect(s.add(s.student, birds, answers)).rejects.toMatchObject(wrong({ [`files.${key(photo)}.upload`]: 'Choose a file for Photo.' }))
    const files = { [key(photo)]: await s.upload(s.student, 'robin.png', png), [key(sheet)]: await s.upload(s.student, 'count.txt', 'one two') }
    const id = await s.add(s.student, birds, { ...answers, ...files })

    const page = await s.single(s.other, birds)
    expect(page.entry).toMatchObject({ id, author: { name: 'Priya Shah' }, isApproved: true, canChange: false })
    expect(page.entry?.answers).toEqual({
      ...answers,
      [key(name)]: 'Robin <b>',
      [key(weight)]: '7.5',
      [key(colours)]: '["Red","Green"]',
      [key(sounds)]: '["Song"]',
      [key(where)]: '51.5, -0.12',
    })
    expect(page.entry?.files).toMatchObject({ [key(photo)]: { name: 'robin.png' }, [key(sheet)]: { name: 'count.txt', size: expect.any(String) } })
    expect((await s.t.http(s.other).get(page.entry?.files[key(photo)]?.url as string)).statusCode).toBe(200)
  })

  test('wrong answers are refused, each at its field and by its name', async () => {
    const birds = await s.database()
    const wrongOnes = [
      [await s.field(birds, 'A', 'text', { is_required: true }), '   ', 'Fill in A.'],
      [await s.field(birds, 'B', 'number'), '1e400', 'Write B as a number, for example 12 or 3.5.'],
      [await s.field(birds, 'C', 'date'), '31/03/2026', 'Write C as a date, for example 2026-03-31.'],
      [await s.field(birds, 'D', 'date'), '2026-02-30', 'Write D as a date, for example 2026-03-31.'],
      [await s.field(birds, 'E', 'menu', { choices: ['x'] }), 'y', 'Choose E from the list.'],
      [await s.field(birds, 'F', 'url'), 'javascript:alert(1)', 'Write F as an address that starts with http:// or https://.'],
      [await s.field(birds, 'G', 'location'), '91, 5', 'Write G as latitude, longitude, for example 51.5074, -0.1278.'],
      [await s.field(birds, 'H', 'text'), ['not', 'text'], 'Fill in H.'],
      [await s.field(birds, 'I', 'checkbox', { choices: ['x'] }), ['x', 'z'], 'Choose I from the list.'],
      [await s.field(birds, 'J', 'radio', { choices: ['x'], is_required: true }), '', 'Choose an answer for J.'],
      [await s.field(birds, 'K', 'text'), 'x'.repeat(1001), 'Use at most 1000 characters for K.'],
    ] as const
    await expect(s.add(s.student, birds, Object.fromEntries(wrongOnes.map(([field, answer]) => [key(field), answer])))).rejects.toMatchObject(
      wrong(Object.fromEntries(wrongOnes.map(([field, , message]) => [`values.${key(field)}`, message]))),
    )
    // Without a value for a field it is as if the box were empty.
    await expect(s.t.as(s.student).records.save({ activityId: birds.id, id: null, entry: {} })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect((await s.list(s.student, birds)).total).toBe(0)
  })

  test('a picture field takes pictures only, and a course can lower the limit', async () => {
    const birds = await s.database()
    const photo = await s.field(birds, 'Photo', 'picture')
    const text = await s.upload(s.student, 'page.txt', 'text')
    await expect(s.add(s.student, birds, { [key(photo)]: text })).rejects.toMatchObject({ cause: { fields: { [`files.${key(photo)}.upload`]: expect.any(String) } } })
    // The note of somebody else is worth nothing.
    const foreign = await s.upload(s.other, 'a.png', png)
    await expect(s.add(s.student, birds, { [key(photo)]: foreign })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    expect(await s.t.db.selectFrom('records').select('id').execute()).toEqual([])
  })

  test('a file stays, is replaced or goes', async () => {
    const birds = await s.database()
    const sheet = await s.field(birds, 'Sheet', 'file', { is_required: true })
    const names = async (id: number) =>
      (await s.t.db.selectFrom('files').select('name').where('attachable_type', '=', 'record').where('attachable_id', '=', id).execute()).map((file) => file.name)
    const id = await s.add(s.student, birds, { [key(sheet)]: await s.upload(s.student, 'old.txt', 'old') })

    await s.save(s.student, birds, id)
    expect(await names(id)).toEqual(['old.txt'])
    await s.save(s.student, birds, id, { [key(sheet)]: await s.upload(s.student, 'new.txt', 'new') })
    expect(await names(id)).toEqual(['new.txt'])

    const remove = { [key(sheet)]: { upload: null, remove: true } }
    await expect(s.save(s.student, birds, id, remove)).rejects.toMatchObject(wrong({ [`files.${key(sheet)}.upload`]: 'Choose a file for Sheet.' }))
    await s.t.db.updateTable('record_fields').set({ is_required: false }).where('id', '=', sheet.id).execute()
    await s.save(s.student, birds, id, remove)
    expect(await names(id)).toEqual([])
    expect(await s.t.db.selectFrom('record_values').select('id').execute()).toEqual([])
  })

  test('an answer to a field that came after the form was opened stays', async () => {
    const birds = await s.database()
    const name = await s.field(birds, 'Name')
    const opened = await s.form(birds, { [key(name)]: 'Wren' })
    const later = await s.field(birds, 'Later')
    const id = await s.add(s.student, birds, { [key(name)]: 'Robin', [key(later)]: 'Kept' })

    await s.t.as(s.student).records.save({ activityId: birds.id, id, entry: opened })
    expect((await s.single(s.student, birds, id)).entry?.answers).toEqual({ [key(name)]: 'Wren', [key(later)]: 'Kept' })
  })
})

describe('approval', () => {
  test('an entry waits, and a change by its author has to wait again', async () => {
    const birds = await s.database({ needs_approval: true })
    const name = await s.field(birds, 'Name')
    const sheet = await s.field(birds, 'Sheet', 'file')
    const teacher = s.t.as(s.teacher).records
    const saved = await s.save(s.student, birds, null, { [key(name)]: 'Heron', [key(sheet)]: await s.upload(s.student, 'a.txt', 'a') })
    expect(saved.isApproved).toBe(false)
    const { id } = saved
    const mine = (await s.single(s.student, birds, id)).entry
    const file = mine?.files[key(sheet)]?.url as string
    expect(mine).toMatchObject({ isApproved: false, canChange: true })

    expect((await s.list(s.other, birds)).entries).toEqual([])
    await expect(s.single(s.other, birds, id)).rejects.toMatchObject(gone)
    expect((await s.t.http(s.other).get(file)).statusCode).toBe(404)
    expect((await s.t.http(s.student).get(file)).statusCode).toBe(200)

    await expect(s.t.as(s.student).records.approve({ activityId: birds.id, ids: [id], on: true })).rejects.toMatchObject(refused)
    expect((await s.list(s.teacher, birds)).waiting).toBe(1)
    expect((await s.list(s.student, birds)).waiting).toBe(0)
    const before = await s.row(id)
    await teacher.approve({ activityId: birds.id, ids: [id], on: true })
    expect(await s.row(id)).toEqual({ ...before, is_approved: true })

    expect((await s.single(s.other, birds, id)).entry?.answers[key(name)]).toBe('Heron')
    expect((await s.t.http(s.other).get(file)).statusCode).toBe(200)
    expect((await s.single(s.student, birds, id)).entry?.canChange).toBe(false)
    await expect(s.t.as(s.student).records.form({ activityId: birds.id, id })).rejects.toMatchObject({
      ...refused,
      message: 'This entry is approved, so it can no longer be changed or deleted.',
    })
    await expect(s.save(s.student, birds, id)).rejects.toMatchObject(refused)
    await expect(s.t.as(s.student).records.remove({ activityId: birds.id, ids: [id] })).rejects.toMatchObject(refused)

    await s.set(birds, { edit_approved: true })
    expect((await s.save(s.student, birds, id, { [key(name)]: 'Grey heron' })).isApproved).toBe(false)
    // A teacher who corrects an entry does not approve it by accident.
    expect((await s.save(s.teacher, birds, id, { [key(name)]: 'Heron' })).isApproved).toBe(false)
    expect((await s.save(s.teacher, birds, null, { [key(name)]: 'Owl' })).isApproved).toBe(true)
  })

  test('staff approve and delete several at once, only those of this database', async () => {
    const [birds, trees] = [await s.database({ needs_approval: true }), await s.database({ needs_approval: true })]
    const ids = [await s.add(s.student, birds), await s.add(s.other, birds), await s.add(s.other, birds)]
    const elsewhere = await s.add(s.student, trees)
    const teacher = s.t.as(s.teacher).records

    await teacher.approve({ activityId: birds.id, ids: [...ids.slice(0, 2), elsewhere], on: true })
    expect(await Promise.all([...ids, elsewhere].map(async (id) => (await s.row(id)).is_approved))).toEqual([true, true, false, false])
    await teacher.approve({ activityId: birds.id, ids: ids.slice(0, 1), on: false })
    expect((await s.list(s.teacher, birds, { waiting: true })).entries.map((entry) => entry.id)).toEqual([ids[0], ids[2]])

    await teacher.remove({ activityId: birds.id, ids: ids.slice(1) })
    expect((await s.list(s.teacher, birds)).total).toBe(1)
    const audits = await s.t.db.selectFrom('audit_events').select(['subject_id', 'data']).where('name', '=', 'record.removed').orderBy('id').execute()
    expect(audits).toEqual(ids.slice(1).map((id) => ({ subject_id: id, data: { user_id: s.other.id } })))

    await expect(teacher.approve({ activityId: birds.id, ids: [elsewhere], on: true })).rejects.toMatchObject(gone)
    await expect(teacher.remove({ activityId: birds.id, ids: [elsewhere] })).rejects.toMatchObject(gone)
    await expect(s.single(s.teacher, birds, elsewhere)).rejects.toMatchObject(gone)
    // What the page asks for when its address holds no number.
    await expect(s.single(s.teacher, birds, 0)).rejects.toMatchObject(gone)
    await expect(teacher.form({ activityId: birds.id, id: elsewhere })).rejects.toMatchObject(gone)
    await expect(s.save(s.teacher, birds, elsewhere)).rejects.toMatchObject(gone)
  })
})

describe('who may do what', () => {
  test('people change only their own entries, and staff change all', async () => {
    const birds = await s.database()
    const name = await s.field(birds, 'Name')
    const id = await s.add(s.student, birds, { [key(name)]: 'Wren' })
    const assistant = await s.t.make.assistant(s.course)

    const other = s.t.as(s.other).records
    await expect(other.form({ activityId: birds.id, id })).rejects.toMatchObject(refused)
    await expect(s.save(s.other, birds, id)).rejects.toMatchObject(refused)
    await expect(other.remove({ activityId: birds.id, ids: [id] })).rejects.toMatchObject(refused)
    await expect(s.single(await s.t.make.user(), birds, id)).rejects.toMatchObject(gone)

    expect((await s.t.as(assistant).records.form({ activityId: birds.id, id })).entry?.answers).toEqual({ [key(name)]: 'Wren' })
    await s.save(assistant, birds, id, { [key(name)]: 'Goldcrest' })
    expect((await s.row(id)).user_id).toBe(s.student.id)

    await s.t.as(s.student).records.remove({ activityId: birds.id, ids: [id] })
    expect((await s.row(id)).deleted_at).not.toBeNull()
    await expect(s.single(s.teacher, birds, id)).rejects.toMatchObject(gone)
  })

  test('comments follow the setting and belong to their author', async () => {
    const birds = await s.database({ allows_comments: true })
    const id = await s.add(s.student, birds)
    const entry = { activityId: birds.id, id }
    const comment = (user: typeof s.student, body: string) => s.t.as(user).records.comment({ ...entry, body })
    const remove = (user: typeof s.student, commentId: number) => s.t.as(user).records.removeComment({ ...entry, commentId })

    await expect(comment(s.other, ' ')).rejects.toMatchObject(refusedInput('Write a comment.'))
    await comment(s.other, 'Nice **find**')
    const [first] = (await s.single(s.other, birds, id)).comments
    expect(first).toMatchObject({ body: 'Nice **find**', author: { name: 'Omar Haddad' }, canDelete: true })
    expect((await s.single(s.student, birds, id)).comments[0]?.canDelete).toBe(false)
    expect((await s.list(s.student, birds)).entries[0]?.comments).toBe(1)

    await expect(remove(s.student, first?.id as number)).rejects.toMatchObject(refused)
    const elsewhere = await s.add(s.student, birds)
    await expect(s.t.as(s.other).records.removeComment({ activityId: birds.id, id: elsewhere, commentId: first?.id as number })).rejects.toMatchObject(gone)
    await remove(s.other, first?.id as number)
    await comment(s.student, 'Mine')
    await remove(s.teacher, (await s.single(s.teacher, birds, id)).comments[0]?.id as number)
    expect((await s.single(s.student, birds, id)).comments).toEqual([])

    await comment(s.student, 'Before')
    await s.set(birds, { allows_comments: false })
    await expect(comment(s.student, 'Late')).rejects.toMatchObject(refused)
    expect(await s.single(s.student, birds, id)).toMatchObject({ canComment: false, comments: [] })
  })

  test('separate groups see only their own entries', async () => {
    const birds = await s.database({}, { group_mode: 'separate' })
    const name = await s.field(birds, 'Name')
    const owls = await s.t.make.groupOf(s.course, [s.student], { name: 'Owls' })
    const foxes = await s.t.make.groupOf(s.course, [s.other], { name: 'Foxes' })
    const loner = await s.t.make.student(s.course)

    // With one group there is nothing to choose.
    const id = await s.add(s.student, birds, { [key(name)]: 'Barn owl' })
    expect((await s.row(id)).group_id).toBe(owls.id)
    await s.add(s.teacher, birds, { [key(name)]: 'For all' })

    expect(await s.column(s.other, birds, name)).toEqual(['For all'])
    await expect(s.single(s.other, birds, id)).rejects.toMatchObject(gone)
    await expect(s.add(s.other, birds, {}, owls.id)).rejects.toMatchObject(wrong({ group: 'Choose a group from the list.' }))
    expect(await s.list(loner, birds)).toMatchObject({ canAdd: false, refusal: 'You are not in a group, so you cannot add entries.' })
    await expect(s.add(loner, birds)).rejects.toMatchObject(refused)

    expect(await s.column(s.teacher, birds, name)).toEqual(['Barn owl', 'For all'])
    expect(await s.column(s.teacher, birds, name, { group: foxes.id })).toEqual(['For all'])
    expect((await s.list(s.teacher, birds)).menu).toMatchObject({ mode: 'separate', everyone: true, groups: [{ name: 'Foxes' }, { name: 'Owls' }] })
    // A group that this person cannot choose shows nothing of itself.
    expect((await s.list(s.other, birds, { group: owls.id })).group).toBeNull()
    expect(await s.column(s.other, birds, name, { group: owls.id })).toEqual(['For all'])

    // An entry keeps its group when its author has left it.
    await s.t.db.deleteFrom('group_members').where('group_id', '=', owls.id).execute()
    await s.t.make.groupOf(s.course, [s.student], { name: 'Wrens' })
    expect((await s.t.as(s.student).records.form({ activityId: birds.id, id })).groups.map((group) => group.name)).toEqual(['Wrens', 'Owls'])
    await expect(s.save(s.student, birds, id)).rejects.toMatchObject(wrong({ group: 'Choose a group.' }))
    await s.save(s.student, birds, id, {}, owls.id)

    // A group with entries stays, so its entries never open to everyone.
    expect(await deleteGroup(await s.t.ctxOf(s.teacher), owls)).toBe(false)
    await s.t.as(s.student).records.remove({ activityId: birds.id, ids: [id] })
    expect(await deleteGroup(await s.t.ctxOf(s.teacher), owls)).toBe(true)
  })
})

describe('limits', () => {
  test('how many entries, and how many before the others open', async () => {
    const birds = await s.database({ max_entries: 2, entries_to_view: 2 })
    const name = await s.field(birds, 'Name')
    const owl = await s.add(s.other, birds, { [key(name)]: 'Owl' })
    await s.add(s.student, birds, { [key(name)]: 'Tit' })

    expect(await s.list(s.student, birds)).toMatchObject({ missingToView: 1, total: 1, canAdd: true, entries: [{ answers: { [key(name)]: 'Tit' } }] })
    await expect(s.single(s.student, birds, owl)).rejects.toMatchObject(gone)
    await s.add(s.student, birds)
    expect((await s.single(s.student, birds, owl)).entry?.id).toBe(owl)

    const refusal = 'You have added the most entries allowed here.'
    expect(await s.list(s.student, birds)).toMatchObject({ missingToView: 0, canAdd: false, refusal })
    await expect(s.t.as(s.student).records.form({ activityId: birds.id, id: null })).rejects.toMatchObject({ ...refused, message: refusal })
    await expect(s.add(s.student, birds)).rejects.toMatchObject({ ...refused, message: refusal })
    for (const _ of [1, 2, 3]) await s.add(s.teacher, birds)
  })

  test('two clicks at the same moment do not pass the limit', async () => {
    const birds = await s.database({ max_entries: 1 })
    const answers = await Promise.allSettled([1, 2, 3].map(() => s.add(s.student, birds)))
    expect(answers.filter((one) => one.status === 'fulfilled')).toHaveLength(1)
    expect((await s.list(s.student, birds)).total).toBe(1)
  })

  test('a read-only period and a closing date stop students, not staff', async () => {
    await s.at('2026-03-10 09:00')
    const birds = await s.database({ read_only_from: new Date('2026-03-09T09:00Z'), read_only_until: new Date('2026-03-11T09:00Z') })
    await s.at('2026-03-08 09:00')
    const id = await s.add(s.student, birds)
    await s.at('2026-03-10 09:00')

    const refusal = 'Entries can only be read at the moment.'
    expect(await s.list(s.student, birds)).toMatchObject({ canAdd: false, refusal, entries: [{ id, canChange: false }] })
    await expect(s.add(s.student, birds)).rejects.toMatchObject({ ...refused, message: refusal })
    await expect(s.save(s.student, birds, id)).rejects.toMatchObject({ ...refused, message: refusal })
    await s.add(s.teacher, birds)

    await s.at('2026-03-12 09:00')
    await s.add(s.student, birds)
    await s.t.db
      .updateTable('activities')
      .set({ closes_at: new Date('2026-03-12T08:00Z') })
      .where('id', '=', birds.id)
      .execute()
    await expect(s.add(s.student, birds)).rejects.toMatchObject(refused)
  })
})

describe('completion', () => {
  test('enough entries complete the activity, and deleting one undoes it', async () => {
    const birds = await s.database({ entries_to_complete: 2, needs_approval: true }, { completion_rule: 'submitted' })
    await s.field(birds, 'Name')
    expect((await s.list(s.student, birds)).missingToComplete).toBe(2)
    await s.add(s.student, birds)
    expect(await s.done(birds, s.student)).toBe(false)
    const second = await s.add(s.student, birds)
    expect(await s.done(birds, s.student)).toBe(true)
    expect((await s.list(s.student, birds)).missingToComplete).toBe(0)
    expect((await s.list(s.teacher, birds)).missingToComplete).toBe(0)

    // The teacher deletes it, and it is the student who has one less.
    await s.t.as(s.teacher).records.remove({ activityId: birds.id, ids: [second] })
    expect(await s.done(birds, s.student)).toBe(false)

    await s.t.as(s.teacher).content.change({
      ...(await s.t.as(s.teacher).content.editForm({ activityId: birds.id })).values,
      activityId: birds.id,
      settings: { ...newDatabase, entries_to_complete: 1 },
    })
    expect(await s.done(birds, s.student)).toBe(true)
  })

  test('the hint follows the completion rule', async () => {
    const manual = await s.database({ entries_to_complete: 3 }, { completion_rule: 'manual' })
    const counted = await s.database({}, { completion_rule: 'submitted' })
    expect((await s.list(s.student, manual)).missingToComplete).toBe(0)
    expect((await s.list(s.student, counted)).missingToComplete).toBe(1)
  })
})
