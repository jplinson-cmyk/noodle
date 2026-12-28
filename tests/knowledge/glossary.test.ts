import { beforeEach, expect, it } from 'vitest'
import { activityType } from '../../server/core/activities.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { readList } from '../../server/modules/knowledge/entries.ts'
import { openGlossary } from '../../server/modules/knowledge/glossary.ts'
import { ownData } from '../../server/modules/knowledge/own-data.ts'
import { startSwitch } from '../../server/rights/index.ts'
import { linkWords } from '../../shared/knowledge-text.ts'
import { renderMarkdown } from '../../shared/markdown.ts'
import { gone, makeScene, queriesOf, refused, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const concepts = (list: { entries: { concept: string }[] }) => list.entries.map((entry) => entry.concept)

it('keeps its settings, and a copy has the categories but no entries', async () => {
  const activity = await s.glossary({ per_page: 25, display_format: 'faq' })
  const type = activityType('glossary')
  expect(await type.load(s.t.ctx, activity)).toEqual({ ...type.defaults, per_page: 25, display_format: 'faq' })
  await expect(s.glossary({ per_page: 201 })).rejects.toMatchObject(wrong({ 'settings.per_page': 'Enter a whole number from 1 to 200.' }))
  await expect(s.glossary({ display_format: 'comic' as 'faq' })).rejects.toMatchObject({ cause: { fields: { 'settings.display_format': expect.any(String) } } })

  await s.glossaryOf(s.teacher).saveCategory({ activityId: activity.id, id: null, name: 'Fish' })
  await s.entry(activity, 'Reef')
  const copy = await duplicateActivity(await s.t.ctxOf(s.teacher), activity)
  expect(await type.load(s.t.ctx, copy)).toMatchObject({ per_page: 25, display_format: 'faq' })
  expect((await s.glossaryOf(s.teacher).categories({ activityId: copy.id })).map((one) => [one.name, one.entries])).toEqual([['Fish', 0]])
  expect((await s.list(s.teacher, copy)).total).toBe(0)
})

it('a student adds an entry with everything on it', async () => {
  const activity = await s.glossary({ display_format: 'full_author' }, { completion_rule: 'submitted' })
  const { id: animals } = await s.make.glossaryCategory({ activity_id: activity.id, name: 'Animals' })
  const { id: foreign } = await s.make.glossaryCategory({ activity_id: (await s.glossary()).id, name: 'Foreign' })
  const api = s.glossaryOf(s.student)
  expect(await api.form({ activityId: activity.id, id: null })).toMatchObject({ categories: [{ id: animals, name: 'Animals' }], entry: null, startsLinked: false })

  const bad = s.entryInput(activity.id, '  ', { definition: ' ' })
  await expect(api.save(bad)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  const input = s.entryInput(activity.id, '  Blue   whale ', {
    definition: 'The **largest** animal. <script>alert(1)</script>',
    keywords: 'Balaenoptera\n\n balaenoptera \r\nBig whale',
  })
  await expect(api.save({ ...input, categories: [foreign] })).rejects.toMatchObject(wrong({ categories: 'One of these categories is no longer there.' }))
  await expect(api.save({ ...input, uploads: [await s.t.http(s.student).upload('virus.exe', 'x')] })).rejects.toMatchObject({ cause: { fields: { uploads: expect.any(String) } } })
  const { id, isApproved } = await api.save({ ...input, categories: [animals], uploads: [await s.t.http(s.student).upload('notes.txt', 'Whale notes')] })
  expect(isApproved).toBe(true)
  expect(await s.rows('activity_completions')).toBe(1)

  const [entry] = (await s.list(s.classmate, activity)).entries
  expect(entry).toMatchObject({ id, concept: 'Blue whale', keywords: ['Balaenoptera', 'Big whale'], categories: ['Animals'], author: 'Ada First', canChange: false, letter: 'B' })
  expect(entry?.files.map((file) => file.name)).toEqual(['notes.txt'])
  expect((await s.t.http(s.classmate).get(entry?.files[0]?.url ?? '')).statusCode).toBe(200)

  // Five files in all, with those that are there already.
  const four = await Promise.all([1, 2, 3, 4, 5].map((n) => s.t.http(s.student).upload(`${n}.txt`, 'x')))
  await expect(api.save({ ...input, id, uploads: four })).rejects.toMatchObject(wrong({ uploads: 'An entry can have 5 files.' }))
  await expect(s.glossaryOf(s.classmate).removeFile({ activityId: activity.id, id, fileId: entry?.files[0]?.id ?? 0 })).rejects.toMatchObject(refused)
  await expect(api.removeFile({ activityId: activity.id, id, fileId: 999 })).rejects.toMatchObject(gone)
  await api.removeFile({ activityId: activity.id, id, fileId: entry?.files[0]?.id ?? 0 })
  expect(await s.rows('files')).toBe(0)
  await expect(api.save({ ...input, id, keywords: Array.from({ length: 21 }, (_, n) => `word ${n}`).join('\n') })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

it('an entry waits for approval', async () => {
  await s.t.at('2026-01-05 09:00')
  const activity = await s.glossary({ approves_by_default: false, always_editable: false })
  const id = await s.entry(activity, 'Plankton', s.student)
  const file = await s.make.file({ attachable_type: 'glossary_entry', attachable_id: id, collection: 'work' })
  const at = { activityId: activity.id, id }

  const own = await s.list(s.student, activity)
  expect([concepts(own), own.entries[0]?.isApproved, own.waiting, own.offered]).toEqual([['Plankton'], false, null, ['alphabet', 'category', 'date']])
  expect((await s.list(s.classmate, activity)).total).toBe(0)
  await expect(s.glossaryOf(s.classmate).entry(at)).rejects.toMatchObject(gone)
  expect((await s.t.http(s.classmate).get(`/files/${file.id}`)).statusCode).toBe(404)
  expect(await s.list(s.classmate, activity, { browse: 'pending' })).toMatchObject({ browse: 'alphabet', total: 0 })
  await expect(s.glossaryOf(s.classmate).approve({ ...at, on: true })).rejects.toMatchObject(gone)
  await expect(s.glossaryOf(s.student).approve({ ...at, on: true })).rejects.toMatchObject(refused)

  expect(await s.list(s.teacher, activity, { browse: 'pending' })).toMatchObject({ waiting: 1, browse: 'pending', entries: [{ concept: 'Plankton', author: 'Ada First' }] })
  await s.glossaryOf(s.teacher).approve({ ...at, on: true })
  expect((await s.list(s.teacher, activity)).waiting).toBe(0)
  expect(concepts(await s.list(s.classmate, activity))).toEqual(['Plankton'])

  // A change by the student goes back to waiting, and an old entry cannot be changed at all.
  expect(await s.glossaryOf(s.student).save({ ...s.entryInput(activity.id, 'Plankton', { definition: 'Tiny drifters' }), id })).toEqual({ id, isApproved: false })
  await s.glossaryOf(s.teacher).approve({ ...at, on: true })
  await s.t.at('2026-01-05 09:31')
  await expect(s.glossaryOf(s.student).form(at)).rejects.toMatchObject({ ...refused, message: 'The time to change this entry has passed.' })
  await expect(s.glossaryOf(s.student).remove(at)).rejects.toMatchObject(refused)
  expect((await s.list(s.student, activity)).entries[0]?.canChange).toBe(false)
})

it('an entry that staff took down stays down when its author changes it', async () => {
  const activity = await s.glossary()
  const id = await s.entry(activity, 'Kelp', s.student)
  await s.glossaryOf(s.teacher).approve({ activityId: activity.id, id, on: false })
  expect(await s.glossaryOf(s.student).save({ ...s.entryInput(activity.id, 'Kelp'), id })).toMatchObject({ isApproved: false })
  expect(await s.glossaryOf(s.teacher).save({ ...s.entryInput(activity.id, 'Kelp'), id })).toMatchObject({ isApproved: true })
})

it('takes the same concept twice only when that is allowed', async () => {
  const activity = await s.glossary()
  const id = await s.entry(activity, 'Éclair', s.teacher, { keywords: 'Choux' })
  const add = (concept: string) => s.entry(activity, concept, s.student)
  const taken = wrong({ concept: 'This concept is already in the glossary.' })
  await expect(add('éclair')).rejects.toMatchObject(taken)
  await expect(add('choux')).rejects.toMatchObject(taken)
  await add('Eclair')
  await s.glossaryOf(s.teacher).save({ ...s.entryInput(activity.id, 'Éclair', { keywords: 'Choux' }), id })
  await s.change(activity, { allows_duplicates: true })
  await add('éclair')
  expect((await s.list(s.teacher, activity, { letter: 'E' })).total).toBe(3)
})

it('two people who add the same concept at the same moment leave one entry', async () => {
  const activity = await s.glossary()
  const both = await Promise.allSettled([s.entry(activity, 'Tide', s.student), s.entry(activity, 'tide', s.classmate)])
  expect(both.map((one) => one.status).toSorted()).toEqual(['fulfilled', 'rejected'])
  expect(await s.rows('glossary_entries')).toBe(1)
})

it('is browsed and searched', async () => {
  await s.t.at('2026-01-05 09:00')
  const activity = await s.glossary({ display_format: 'full_author' })
  const { id: animals } = await s.make.glossaryCategory({ activity_id: activity.id, name: 'Animals' })
  const anemone = await s.entry(activity, 'Anemone', s.teacher, { categories: [animals], definition: 'Stings its prey' })
  await s.t.at('2026-01-05 09:01')
  await s.entry(activity, 'Barnacle', s.student, { keywords: 'Acorn shell' })
  await s.t.at('2026-01-05 09:02')
  await s.entry(activity, '42 fathoms')
  const shown = async (input: Parameters<typeof s.list>[2]) => concepts(await s.list(s.student, activity, input))

  expect(await shown({})).toEqual(['42 fathoms', 'Anemone', 'Barnacle'])
  expect(await shown({ letter: 'A' })).toEqual(['Anemone'])
  expect(await shown({ letter: 'special' })).toEqual(['42 fathoms'])
  expect(await shown({ letter: 'nonsense' })).toHaveLength(3)
  expect(await shown({ browse: 'category', category: String(animals) })).toEqual(['Anemone'])
  expect(await shown({ browse: 'category', category: 'none' })).toEqual(['42 fathoms', 'Barnacle'])
  expect(await shown({ browse: 'category', category: '1; drop table' })).toHaveLength(3)
  expect(await shown({ browse: 'date', sort: 'oldest' })).toEqual(['Anemone', 'Barnacle', '42 fathoms'])
  expect(await shown({ browse: 'date' })).toEqual(['42 fathoms', 'Barnacle', 'Anemone'])
  await s.t.at('2026-01-05 09:03')
  await s.glossaryOf(s.teacher).save({ ...s.entryInput(activity.id, 'Anemone', { definition: 'Stings its prey' }), id: anemone })
  expect(await shown({ browse: 'date', sort: 'updated' })).toEqual(['Anemone', '42 fathoms', 'Barnacle'])
  expect(await shown({ browse: 'author' })).toEqual(['Barnacle', '42 fathoms', 'Anemone'])

  expect(await shown({ search: 'stings', letter: 'B' })).toEqual(['Anemone'])
  expect(await shown({ search: 'stings', fullText: false })).toEqual([])
  expect(await shown({ search: 'acorn', fullText: false })).toEqual(['Barnacle'])
  expect(await shown({ search: '%' })).toEqual([])
  await s.entry(activity, 'C:\\temp')
  expect(await shown({ search: 'c:\\temp' })).toEqual(['C:\\temp'])

  await s.change(activity, { display_format: 'dictionary', per_page: 2 })
  const plain = await s.list(s.student, activity, { browse: 'author', page: 99 })
  // A layout without authors names them nowhere, and a page too far is the last one.
  expect([plain.browse, plain.page, concepts(plain), JSON.stringify(plain).includes('Tara')]).toEqual(['alphabet', 2, ['Barnacle', 'C:\\temp'], false])
})

it('people comment where that is allowed and delete their own comments', async () => {
  const activity = await s.glossary()
  const at = { activityId: activity.id, id: await s.entry(activity, 'Coral') }
  await expect(s.glossaryOf(s.student).comment({ ...at, body: 'Nice' })).rejects.toMatchObject({ ...refused, message: 'Comments are switched off.' })
  expect((await s.glossaryOf(s.student).entry(at)).comments).toBeNull()
  await s.change(activity, { allows_comments: true })
  await expect(s.glossaryOf(s.student).comment({ ...at, body: ' ' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  expect(await s.glossaryOf(s.student).comment({ ...at, body: '<b>Nice</b>' })).toEqual({ page: 1 })

  const seen = await s.glossaryOf(s.classmate).entry(at)
  expect(seen.comments).toMatchObject({ total: 1, canAdd: true, rows: [{ body: '<b>Nice</b>', author: { name: 'Ada First' }, canDelete: false }] })
  const commentId = seen.comments?.rows[0]?.id ?? 0
  await expect(s.glossaryOf(s.classmate).removeComment({ ...at, commentId })).rejects.toMatchObject(refused)
  const other = await s.entry(activity, 'Kelp')
  await expect(s.glossaryOf(s.teacher).removeComment({ ...at, id: other, commentId })).rejects.toMatchObject(gone)
  await s.glossaryOf(s.student).removeComment({ ...at, commentId })
  expect((await s.glossaryOf(s.student).entry(at)).comments).toMatchObject({ total: 0, rows: [] })

  for (let n = 0; n < 30; n++) await s.make.glossaryComment({ glossary_entry_id: at.id, user_id: s.teacher.id })
  expect(await s.glossaryOf(s.classmate).comment({ ...at, body: 'Last' })).toEqual({ page: 2 })
  expect((await s.glossaryOf(s.classmate).entry({ ...at, page: 2 })).comments?.rows.map((row) => row.body)).toEqual(['Last'])
  expect((await s.list(s.student, activity, { letter: 'C' })).entries[0]?.comments).toBe(31)
})

it('teachers look after the categories', async () => {
  const activity = await s.glossary()
  const api = s.glossaryOf(s.teacher)
  const name = (name: string, id: number | null = null) => api.saveCategory({ activityId: activity.id, id, name })
  await name(' Animals ')
  await expect(name('Animals')).rejects.toMatchObject(wrong({ name: 'There is a category with this name already.' }))
  await expect(name(' ')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  const [animals] = await api.categories({ activityId: activity.id })
  const id = animals?.id ?? 0
  const entry = await s.entry(activity, 'Coral', s.teacher, { categories: [id] })
  await name('Animals', id)
  await name('Sea animals', id)
  expect(await api.categories({ activityId: activity.id })).toEqual([{ id, name: 'Sea animals', entries: 1 }])

  const foreign = await s.make.glossaryCategory({ activity_id: (await s.glossary()).id })
  await expect(name('Mine', foreign.id)).rejects.toMatchObject(gone)
  await expect(api.removeCategory({ activityId: activity.id, id: foreign.id })).rejects.toMatchObject(gone)
  await api.removeCategory({ activityId: activity.id, id })
  expect((await api.entry({ activityId: activity.id, id: entry })).entry.categories).toEqual([])
})

it('entries go out and come in as a spreadsheet', async () => {
  const from = await s.glossary()
  const { id: animals } = await s.make.glossaryCategory({ activity_id: from.id, name: 'Animals' })
  await s.entry(from, '=Coral', s.teacher, { definition: 'Two\nlines, "quoted"', keywords: 'Reef\nPolyp', categories: [animals], is_linked: true, is_whole_word: false })
  await s.entry(from, 'Kelp')
  await s.glossaryOf(s.teacher).approve({ activityId: from.id, id: await s.entry(from, 'Waiting'), on: false })
  const file = await s.t.http(s.teacher).get(`/activities/${from.id}/glossary/export`)
  expect([file.statusCode, file.headers['content-disposition']]).toEqual([200, expect.stringContaining('words.csv')])
  expect(file.body).not.toContain('Waiting')
  expect(await s.events('glossary_entries.downloaded')).toHaveLength(1)

  const to = await s.glossary({}, { completion_rule: 'submitted' })
  await s.entry(to, 'kelp')
  const take = async (text: string) => s.glossaryOf(s.teacher).importEntries({ activityId: to.id, csv: await s.t.http(s.teacher).upload('words.csv', text) })
  expect(await take(file.body)).toEqual({ added: 1, skipped: 1 })
  const { entries } = await s.list(s.teacher, to, { search: 'coral' })
  expect(entries).toMatchObject([{ concept: '=Coral', definition: 'Two\nlines, "quoted"', keywords: ['Reef', 'Polyp'], categories: ['Animals'], isApproved: true }])
  expect((await s.glossaryOf(s.teacher).form({ activityId: to.id, id: entries[0]?.id ?? 0 })).entry).toMatchObject({
    is_linked: true,
    is_case_sensitive: false,
    is_whole_word: false,
  })

  // One bad row, and nothing is added.
  const problem = async (text: string) =>
    take(text).then(
      () => 'none',
      (error) => error.cause.fields.csv,
    )
  expect(await problem('Concept;Definition\nShrimp;Small\nSquid;')).toBe('Row 3: Enter a definition.')
  expect(await problem('Word,Meaning\nShrimp,Small')).toBe('The first row must name the columns "concept" and "definition".')
  expect(await problem('concept,definition')).toContain('between 1 and 1000 entries')
  expect(await problem(`concept,definition\n${'a,b\n'.repeat(1001)}`)).toContain('between 1 and 1000 entries')
  expect(await problem(`concept,definition\n${',b\n'.repeat(12)}`)).toMatch(/^Row 2: Enter a concept\.\n[\s\S]*Row 11: Enter a concept\.\nAnd 2 more rows\.$/)
  await expect(s.glossaryOf(s.teacher).importEntries({ activityId: to.id, csv: null })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  expect((await s.list(s.teacher, to)).total).toBe(2)

  // A word that stands in the file twice comes in once, and a new category is made once.
  expect(await take('concept,definition,categories\nTide,a,Sea|sea\ntide,b,Sea\nWave,c,SEA')).toEqual({ added: 2, skipped: 1 })
  expect((await s.glossaryOf(s.teacher).categories({ activityId: to.id })).map((one) => [one.name, one.entries])).toEqual([
    ['Animals', 1],
    ['Sea', 2],
  ])
})

it('prints the approved entries', async () => {
  const activity = await s.glossary({ allows_print: false, approves_by_default: false })
  await s.entry(activity, 'Coral')
  await s.entry(activity, 'Secret', s.student)
  await expect(s.glossaryOf(s.student).print({ activityId: activity.id })).rejects.toMatchObject(refused)
  expect(await s.glossaryOf(s.teacher).print({ activityId: activity.id })).toMatchObject({ title: 'Words', entries: [{ concept: 'Coral', author: null }] })
  await s.change(activity, { allows_print: true })
  // Not the student's own entry that still waits.
  expect(concepts(await s.glossaryOf(s.student).print({ activityId: activity.id }))).toEqual(['Coral'])
})

it('reaches no entry through another glossary, and a closed one can only be read', async () => {
  const activity = await s.glossary({ allows_comments: true })
  const at = { activityId: activity.id, id: await s.entry(activity, 'Coral', s.student) }
  const foreign = { activityId: activity.id, id: await s.entry(await s.glossary(), 'Foreign') }
  const api = s.glossaryOf(s.teacher)
  for (const call of [api.entry, api.form, api.remove]) await expect(call(foreign)).rejects.toMatchObject(gone)
  for (const id of [2_147_483_648, 9_007_199_254_740_991]) await expect(api.entry({ activityId: activity.id, id })).rejects.toMatchObject(gone)
  await expect(api.approve({ ...foreign, on: true })).rejects.toMatchObject(gone)
  await expect(api.save({ ...s.entryInput(activity.id, 'X'), id: foreign.id })).rejects.toMatchObject(gone)
  await expect(api.comment({ ...foreign, body: 'x' })).rejects.toMatchObject(gone)
  await expect(api.entry({ activityId: (await s.wiki()).id, id: at.id })).rejects.toMatchObject(gone)

  await s.db
    .updateTable('activities')
    .set({ closes_at: new Date(Date.now() - 60_000) })
    .where('id', '=', activity.id)
    .execute()
  const own = s.glossaryOf(s.student)
  await expect(own.form({ activityId: activity.id, id: null })).rejects.toMatchObject(refused)
  await expect(own.save({ ...s.entryInput(activity.id, 'Reef'), id: at.id })).rejects.toMatchObject(refused)
  await expect(own.comment({ ...at, body: 'Late' })).rejects.toMatchObject(refused)
  expect(await own.entry(at)).toMatchObject({ entry: { concept: 'Coral', canChange: false }, comments: { canAdd: false } })
})

it('a teacher who tries out the student role leaves nothing behind', async () => {
  const activity = await s.glossary({ allows_comments: true })
  const at = { activityId: activity.id, id: await s.entry(activity, 'Coral') }
  await startSwitch(await s.t.ctxOf(s.teacher), s.course, 'student')
  const api = s.glossaryOf(s.teacher)
  await expect(api.form({ activityId: activity.id, id: null })).rejects.toMatchObject(refused)
  await expect(api.form(at)).rejects.toMatchObject(refused)
  await expect(api.comment({ ...at, body: 'x' })).rejects.toMatchObject(refused)
  expect(await api.entry(at)).toMatchObject({ staff: false, entry: { definition: 'Meaning of Coral' } })
  expect([await s.rows('glossary_entries'), await s.rows('glossary_comments')]).toEqual([1, 0])
})

it('deleting the last entry takes the completion back, and a reset clears the entries', async () => {
  const activity = await s.glossary({}, { completion_rule: 'submitted' })
  const id = await s.entry(activity, 'Coral', s.student)
  const second = await s.entry(activity, 'Reef', s.student)
  const type = activityType('glossary')
  expect(await type.submitters(s.t.ctx, activity)).toEqual([s.student.id])
  await s.glossaryOf(s.student).remove({ activityId: activity.id, id: second })
  expect(await s.rows('activity_completions')).toBe(1)
  await s.glossaryOf(s.student).remove({ activityId: activity.id, id })
  expect([await s.rows('activity_completions'), (await s.list(s.teacher, activity)).total]).toEqual([0, 0])
  expect(await s.events('glossary.entry_deleted')).toEqual([{ concept: 'Reef' }, { concept: 'Coral' }])

  await s.entry(activity, 'Kelp', s.student)
  await type.reset(s.t.ctx, activity)
  expect([await s.rows('activity_completions'), (await s.list(s.teacher, activity)).total]).toEqual([0, 0])
})

it('a teacher who corrects the entry of a student does not finish the activity for them', async () => {
  const activity = await s.glossary()
  const id = await s.entry(activity, 'Coral', s.student)
  await s.db.updateTable('activities').set({ completion_rule: 'submitted' }).where('id', '=', activity.id).execute()
  await s.glossaryOf(s.teacher).save({ ...s.entryInput(activity.id, 'Coral'), id })
  expect(await s.rows('activity_completions')).toBe(0)
  await s.glossaryOf(s.student).save({ ...s.entryInput(activity.id, 'Coral'), id })
  expect(await s.rows('activity_completions')).toBe(1)
})

it('the list asks no question per entry', async () => {
  const activity = await s.glossary({ display_format: 'full_author', per_page: 50, allows_comments: true })
  const count = async (user: typeof s.teacher) =>
    queriesOf(await s.t.ctxOf(user), async (ctx) =>
      readList(ctx, await openGlossary(ctx, activity.id), { browse: '', letter: '', category: '', sort: '', search: '', fullText: true, page: 1 }),
    )
  await s.entry(activity, 'Entry 0', s.classmate)
  await s.entry(activity, 'My entry 0', s.student)
  const [staff, student] = [await count(s.teacher), await count(s.student)]
  for (let n = 1; n <= 8; n++) {
    await s.entry(activity, `Entry ${n}`, s.classmate)
    await s.entry(activity, `My entry ${n}`, s.student)
  }
  expect(await count(s.teacher)).toBeLessThanOrEqual(staff)
  expect(await count(s.student)).toBeLessThanOrEqual(student)
})

it('gives the words that a person can be led to', async () => {
  const activity = await s.glossary()
  const linked = { is_linked: true }
  const hole = await s.entry(activity, 'Black hole', s.teacher, { ...linked, keywords: 'R&D' })
  const reef = await s.entry(activity, 'Reef', s.teacher, { ...linked, is_case_sensitive: true })
  await s.entry(activity, 'plain')
  await s.glossaryOf(s.teacher).approve({ activityId: activity.id, id: await s.entry(activity, 'secret', s.teacher, linked), on: false })
  const hidden = await s.glossary({}, { is_visible: false })
  await s.entry(hidden, 'quasar', s.teacher, linked)
  const elsewhere = await s.make.glossary({ course_id: (await s.make.course()).id })
  await s.make.glossaryEntry({ activity_id: elsewhere.id, concept: 'nebula', is_linked: true })

  const wordsOf = async (user: typeof s.teacher) => s.glossaryOf(user).words({ courseId: s.course.id })
  const words = await wordsOf(s.student)
  expect(words).toEqual([
    { entry: hole, activity: activity.id, name: 'Black hole', exact: false, whole: true },
    { entry: reef, activity: activity.id, name: 'Reef', exact: true, whole: true },
    { entry: hole, activity: activity.id, name: 'R&amp;D', exact: false, whole: true },
  ])
  expect((await wordsOf(s.teacher)).map((word) => word.name)).toContain('quasar')
  expect(linkWords(renderMarkdown('A black hole'), words)).toBe(`<p>A <a href="/activities/${activity.id}/glossary/entries/${hole}" class="decoration-dotted">black hole</a></p>\n`)
  await expect(wordsOf(await s.make.user())).rejects.toMatchObject(gone)
})

it('knows what one person wrote', async () => {
  const activity = await s.glossary({ allows_comments: true })
  const id = await s.entry(activity, 'Coral', s.student, { keywords: 'Reef\nPolyp' })
  await s.entry(activity, 'Kelp')
  await s.glossaryOf(s.student).comment({ activityId: activity.id, id, body: 'My own' })
  const wiki = await s.wiki()
  await s.page(wiki, 'Home', 'My page', s.student)
  await s.wikiOf(s.student).comment({ activityId: wiki.id, space: 'all', title: 'Home', body: 'Look' })
  const written_at = expect.any(Date)
  expect(await ownData(s.t.ctx, s.student.id)).toEqual({
    glossary_entries: [{ glossary: 'Words', created_at: written_at, concept: 'Coral', definition: 'Meaning of Coral', keywords: ['Reef', 'Polyp'] }],
    glossary_comments: [{ created_at: written_at, body: 'My own' }],
    wiki_edits: [{ created_at: written_at, title: 'Home', body: 'My page' }],
    wiki_comments: [{ created_at: written_at, body: 'Look' }],
  })
})
