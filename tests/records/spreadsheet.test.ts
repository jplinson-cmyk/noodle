import { beforeEach, expect, test } from 'vitest'
import { gone, key, makeScene, png, refusedInput, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const read = async (activity: { id: number }, text: string, group: number | null = null) =>
  s.t.as(s.teacher).records.importRows({ activityId: activity.id, csv: await s.t.http(s.teacher).upload('birds.csv', text), group })
const sent = (activity: { id: number }, query = '') => s.t.http(s.teacher).get(`/activities/${activity.id}/database/entries/export${query}`)

test('entries go out as a spreadsheet and come back in', async () => {
  const birds = await s.database({ needs_approval: true })
  const name = await s.field(birds, 'Name', 'text', { is_required: true })
  const weight = await s.field(birds, 'Weight', 'number')
  const colours = await s.field(birds, 'Colours', 'checkbox', { choices: ['Red', 'Blue'] })
  const notes = await s.field(birds, 'Notes', 'textarea')
  const photo = await s.field(birds, 'Photo', 'picture')
  await s.add(s.student, birds, {
    ...{ [key(name)]: '=HYPERLINK("x"), "quoted"', [key(weight)]: '-5', [key(colours)]: ['Red', 'Blue'], [key(notes)]: 'One\n\n- two; three' },
    [key(photo)]: await s.upload(s.student, 'robin.png', png),
  })

  const answer = await sent(birds)
  expect(answer.headers['content-disposition']).toContain('birds-entries.csv')
  expect(answer.headers['content-type']).toContain('text/csv')
  expect(answer.body.startsWith('\ufeffName,Weight,Colours,Notes,Photo,"Added by",Email,"Added (UTC)","Changed (UTC)",Approved\n')).toBe(true)
  expect(answer.body).toContain(`"'=HYPERLINK(""x""), ""quoted""",-5,"Red | Blue","One\n`)
  expect(answer.body).toContain(`,robin.png,"Priya Shah",${s.student.email},`)
  expect(answer.body.trimEnd()).toMatch(/,No$/)
  const event = await s.t.db.selectFrom('audit_events').select(['subject_id', 'course_id']).where('name', '=', 'database_entries.downloaded').executeTakeFirstOrThrow()
  expect(event).toEqual({ subject_id: birds.id, course_id: s.course.id })

  expect(await read(birds, answer.body)).toBe(1)
  const { entries } = await s.list(s.teacher, birds)
  expect(entries[1]).toMatchObject({ isApproved: true, author: { name: 'Tomas Reyes' } })
  expect(entries[1]?.answers).toEqual(entries[0]?.answers)
})

test('one wrong row, and nothing comes in', async () => {
  const birds = await s.database()
  await s.field(birds, 'Name', 'text', { is_required: true })
  await s.field(birds, 'Weight', 'number')
  const problem = (csv: string) => wrong({ csv })

  await expect(read(birds, 'name;weight\nSwan;9\nDuck;heavy\n;3\n')).rejects.toMatchObject(problem('Row 3: Write Weight as a number, for example 12 or 3.5.\nRow 4: Fill in Name.'))
  await expect(read(birds, `Name,Weight\n${'x,y\n'.repeat(12)}`)).rejects.toMatchObject({ cause: { fields: { csv: expect.stringMatching(/^(Row .*\n){10}And 2 more rows\.$/) } } })
  await expect(read(birds, 'Weight\n3\n')).rejects.toMatchObject(problem('The file has no column "Name", and that field is required.'))
  await expect(read(birds, 'Name\n')).rejects.toMatchObject(problem('The file has no rows under the column names.'))
  await expect(read(birds, `Name\n${'x\n'.repeat(1001)}`)).rejects.toMatchObject(problem('Import at most 1000 rows at a time.'))
  await expect(s.t.as(s.teacher).records.importRows({ activityId: birds.id, csv: null, group: null })).rejects.toMatchObject(refusedInput('Choose a CSV file.'))
  expect((await s.list(s.teacher, birds)).total).toBe(0)

  const free = await s.database()
  await s.field(free, 'Place')
  await expect(read(free, 'Else\nx\n')).rejects.toMatchObject(problem('No column has the name of a field. Write the field names in the first row.'))
})

test('a thousand rows at once stay in their order', async () => {
  const birds = await s.database()
  const name = await s.field(birds, 'Name')
  expect(await read(birds, `Other;NAME\n${Array.from({ length: 1000 }, (_, i) => `x;Bird ${i + 1}\n`).join('')}`)).toBe(1000)
  expect((await s.column(s.teacher, birds, name)).slice(0, 3)).toEqual(['Bird 1', 'Bird 2', 'Bird 3'])
  expect((await s.column(s.teacher, birds, name, { page: 50 })).at(-1)).toBe('Bird 1000')
})

test('an import can go to one group, and warns about files that are required', async () => {
  const birds = await s.database({}, { group_mode: 'separate' })
  await s.field(birds, 'Name')
  await s.field(birds, 'Photo', 'picture', { is_required: true })
  await s.field(birds, 'Sheet', 'file')
  const owls = await s.t.make.groupOf(s.course, [], { name: 'Owls' })
  const foreign = await s.t.make.group()

  expect(await s.t.as(s.teacher).records.importForm({ activityId: birds.id })).toMatchObject({
    columns: [{ name: 'Name' }],
    leftOut: ['Photo'],
    groups: [{ id: owls.id, name: 'Owls' }],
  })
  await expect(read(birds, 'Name\nSwan\n', foreign.id)).rejects.toMatchObject(wrong({ group: 'Choose a group from the list.' }))
  await read(birds, 'Name\nSwan\n', owls.id)
  await read(birds, 'Name\nDuck\n')
  const rows = await s.t.db.selectFrom('records').select('group_id').orderBy('id').execute()
  expect(rows.map((row) => row.group_id)).toEqual([owls.id, null])

  // One group, with what is for everyone.
  const foxes = await s.t.make.groupOf(s.course, [], { name: 'Foxes' })
  const only = async (query: string) => (await sent(birds, query)).body.split('\n').length - 2
  expect([await only(''), await only(`?group=${owls.id}`), await only(`?group=${foxes.id}`)]).toEqual([2, 2, 1])
  expect((await sent(birds, `?group=${foreign.id}`)).statusCode).toBe(404)
  expect((await sent(birds, '?group=x')).statusCode).toBe(404)
  await expect(s.t.as(s.teacher).records.importForm({ activityId: (await s.t.make.wiki({ course_id: s.course.id })).id })).rejects.toMatchObject(gone)
})
