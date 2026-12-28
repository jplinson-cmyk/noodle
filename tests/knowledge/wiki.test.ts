import { beforeEach, expect, it } from 'vitest'
import { activityForm, activityType } from '../../server/core/activities.ts'
import { deleteGroup } from '../../server/core/groups.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { startSwitch } from '../../server/rights/index.ts'
import { clash, gone, makeScene, refused, type Scene } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const home = (wiki: { id: number }, title = 'Home', space = 'all') => ({ activityId: wiki.id, space, title })
type User = Scene['student']
const read = (user: User, wiki: { id: number }, where: { space?: string; title?: string } = {}) => s.wikiOf(user).page({ activityId: wiki.id, ...where })
const bodyOf = async (user: User, wiki: { id: number }, where: { space?: string; title?: string } = {}) => (await read(user, wiki, where)).wiki?.page?.body

// ---- Settings

it('needs a first page, which keeps its name, and a mode, which stays once somebody has written', async () => {
  await expect(s.wiki({ first_page: '' })).rejects.toMatchObject({ cause: { fields: { 'settings.first_page': expect.any(String) } } })
  await expect(s.wiki({ first_page: 'A [bad] name' })).rejects.toMatchObject({ cause: { fields: { 'settings.first_page': expect.any(String) } } })
  const wiki = await s.wiki({ first_page: ' Welcome ' })
  const settings = async () => (await activityForm(await s.t.ctxOf(s.teacher), wiki)).settings
  expect(await settings()).toEqual({ mode: 'collaborative', first_page: 'Welcome' })

  await s.change(wiki, { first_page: 'Renamed', mode: 'individual' })
  expect(await settings()).toEqual({ mode: 'individual', first_page: 'Welcome' })
  expect(await s.wikiOf(s.teacher).isStarted({ activityId: wiki.id })).toBe(false)

  const page = await s.page(wiki, 'Welcome', 'Hello', s.student, `u${s.student.id}`)
  expect(await s.wikiOf(s.teacher).isStarted({ activityId: wiki.id })).toBe(true)
  await s.change(wiki, { mode: 'collaborative' })
  expect(await settings()).toMatchObject({ mode: 'individual' })
  // A page that was removed can come back, so it counts too.
  await s.wikiOf(s.teacher).removePage({ activityId: wiki.id, space: page.space, pageId: page.id })
  expect(await s.wikiOf(s.teacher).isStarted({ activityId: wiki.id })).toBe(true)
})

// ---- Pages and links

it('a student writes the first page and then a page it links to', async () => {
  const wiki = await s.wiki()
  expect((await read(s.student, wiki)).wiki).toMatchObject({ space: 'all', title: 'Home', canWrite: true, staff: false, page: null, spaces: [{ value: 'all' }] })
  expect(await s.wikiOf(s.student).startWriting(home(wiki))).toEqual({ writer: null, body: '', number: 0 })
  await expect(s.wikiOf(s.student).save({ ...home(wiki), body: ' ', base: 0 })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  expect(await s.wikiOf(s.student).save({ ...home(wiki), body: 'See [[Water cycle|the cycle]].', base: 0 })).toBe('created')

  const first = (await read(s.classmate, wiki)).wiki
  expect(first?.page).toMatchObject({ body: 'See [[Water cycle|the cycle]].', writer: 'Ada First', number: 1, unwritten: ['water cycle'] })
  await s.wikiOf(s.classmate).save({ ...home(wiki, 'Water cycle'), body: 'Rain.', base: 0 })
  expect((await read(s.student, wiki)).wiki?.page?.unwritten).toEqual([])
  // A title is the same page whatever its capitals and spaces.
  expect((await read(s.student, wiki, { title: ' water  CYCLE ' })).wiki).toMatchObject({ title: 'Water cycle', page: { body: 'Rain.' } })
  expect(await s.events('wiki.page_created')).toEqual([
    { title: 'Home', version: 1 },
    { title: 'Water cycle', version: 1 },
  ])
})

it('does not find a bad address', async () => {
  const wiki = await s.wiki()
  await s.page(wiki, 'Home', 'One')
  for (const space of [`u${s.classmate.id}`, 'g1', 'c', 'u999999999999999999999', 'g-1', ' all']) await expect(read(s.student, wiki, { space })).rejects.toMatchObject(gone)
  for (const title of ['a|b', 'a [b]', 'a'.repeat(201)]) await expect(read(s.student, wiki, { title })).rejects.toMatchObject(gone)
  expect((await read(s.student, wiki, { space: '', title: ' ' })).wiki).toMatchObject({ title: 'Home' })
  // Letters that are none, from a broken address.
  for (const title of ['a\u0000b', 'a\ud800b']) expect((await read(s.student, wiki, { title })).wiki?.page).toBeNull()
  for (const numbers of [[99], [2_147_483_648], [1, 9_007_199_254_740_991]]) {
    await expect(s.wikiOf(s.student).versions({ ...home(wiki), numbers })).rejects.toMatchObject(gone)
  }
  await expect(read(await s.make.user(), wiki)).rejects.toMatchObject(gone)
  await expect(read(s.student, await s.glossary())).rejects.toMatchObject(gone)
})

it('stores a title of 200 letters that grow when they become small, and removes and restores the page', async () => {
  const wiki = await s.wiki()
  const title = 'İ'.repeat(200)
  const page = await s.page(wiki, title, 'Long')
  await s.wikiOf(s.teacher).removePage({ activityId: wiki.id, space: 'all', pageId: page.id })
  await s.wikiOf(s.teacher).restorePage({ activityId: wiki.id, space: 'all', pageId: page.id })
  expect(await bodyOf(s.student, wiki, { title })).toBe('Long')
})

// ---- Writing together

it('a page is locked while somebody writes', async () => {
  await s.t.at('2026-01-05 09:00')
  const wiki = await s.wiki()
  const page = await s.page(wiki, 'Home', 'One')
  const at = home(wiki)
  expect(await s.wikiOf(s.student).startWriting(at)).toEqual({ writer: null, body: 'One', number: 1 })
  expect(await s.wikiOf(s.classmate).startWriting(at)).toEqual({ writer: 'Ada First' })
  await expect(s.wikiOf(s.classmate).save({ ...at, body: 'Mine', base: 1 })).rejects.toMatchObject({
    cause: { fields: { body: expect.stringContaining('writing in this page now') } },
  })
  await expect(s.wikiOf(s.classmate).startWriting({ ...at, force: true })).rejects.toMatchObject(refused)

  // The browser keeps the lock alive, and it ends three minutes after the last call.
  await s.t.at('2026-01-05 09:02')
  expect(await s.wikiOf(s.student).keepWriting(at)).toEqual({ writer: null })
  await s.t.at('2026-01-05 09:04')
  expect(await s.wikiOf(s.classmate).startWriting(at)).toEqual({ writer: 'Ada First' })
  await s.t.at('2026-01-05 09:06')
  expect(await s.wikiOf(s.classmate).startWriting(at)).toMatchObject({ writer: null })
  await s.wikiOf(s.student).stopWriting(at)
  const locked = async () => (await s.db.selectFrom('wiki_pages').select('locked_by').where('id', '=', page.id).executeTakeFirstOrThrow()).locked_by
  expect(await locked()).toBe(s.classmate.id)
  await s.wikiOf(s.classmate).stopWriting(at)
  expect(await locked()).toBeNull()
})

it('a writer hears that staff took the page over, and nobody writes over a newer version unawares', async () => {
  const wiki = await s.wiki()
  const page = await s.page(wiki, 'Home', 'One')
  const at = home(wiki)
  await s.wikiOf(s.student).startWriting(at)
  expect(await s.wikiOf(s.teacher).startWriting(at)).toEqual({ writer: 'Ada First' })
  expect(await s.wikiOf(s.teacher).startWriting({ ...at, force: true })).toMatchObject({ writer: null, body: 'One' })
  expect(await s.wikiOf(s.student).keepWriting(at)).toEqual({ writer: 'Tara Teacher' })
  expect(await s.wikiOf(s.teacher).save({ ...at, body: 'Text by Tara', base: 1 })).toBe('saved')

  await expect(s.wikiOf(s.student).save({ ...at, body: 'Text by Ada', base: 1 })).rejects.toMatchObject({
    cause: { fields: { body: expect.stringContaining('Someone saved this page') } },
  })
  expect(await s.texts(page)).toEqual(['One', 'Text by Tara'])
  await s.wikiOf(s.student).save({ ...at, body: 'Text by Ada', base: 2 })
  expect(await s.texts(page)).toEqual(['One', 'Text by Tara', 'Text by Ada'])
})

it('two people who write at the same moment do not lose a text', async () => {
  const wiki = await s.wiki()
  const save = (user: User, body: string, base: number) => s.wikiOf(user).save({ ...home(wiki), body, base })
  // The same new page.
  const first = await Promise.allSettled([save(s.student, 'A', 0), save(s.classmate, 'B', 0)])
  expect(first.map((one) => one.status).toSorted()).toEqual(['fulfilled', 'rejected'])
  // The next version of it.
  const second = await Promise.allSettled([save(s.student, 'C', 1), save(s.classmate, 'D', 1)])
  expect(second.map((one) => one.status).toSorted()).toEqual(['fulfilled', 'rejected'])
  expect([await s.rows('wiki_pages'), await s.rows('wiki_versions')]).toEqual([1, 2])
})

it('saving without a change makes no version', async () => {
  const wiki = await s.wiki()
  const page = await s.page(wiki, 'Home', 'One')
  const at = home(wiki)
  await s.wikiOf(s.student).startWriting(at)
  expect(await s.wikiOf(s.student).save({ ...at, body: 'One', base: 1 })).toBe('same')
  expect((await s.db.selectFrom('wiki_pages').select('locked_by').executeTakeFirstOrThrow()).locked_by).toBeNull()
  await s.page(wiki, 'Home', 'Two')
  await s.page(wiki, 'Home', 'One', s.student)
  expect(await s.wikiOf(s.student).restoreVersion({ ...at, number: 1 })).toBe(false)
  expect(await s.wikiOf(s.student).restoreVersion({ ...at, number: 2 })).toBe(true)
  expect(await s.texts(page)).toEqual(['One', 'Two', 'One', 'Two'])
  // Not while somebody else writes.
  await s.wikiOf(s.classmate).startWriting(at)
  await expect(s.wikiOf(s.student).restoreVersion({ ...at, number: 1 })).rejects.toMatchObject(clash(expect.stringContaining('Ben Second is writing in this page now')))
})

it('a closed wiki can be read but not written', async () => {
  const wiki = await s.wiki()
  await s.page(wiki, 'Home', 'One')
  await s.db
    .updateTable('activities')
    .set({ closes_at: new Date(Date.now() - 60_000) })
    .where('id', '=', wiki.id)
    .execute()
  const [api, at] = [s.wikiOf(s.student), home(wiki)]
  expect((await read(s.student, wiki)).wiki).toMatchObject({ canWrite: false, page: { body: 'One' } })
  await expect(api.startWriting(at)).rejects.toMatchObject(refused)
  await expect(api.save({ ...at, body: 'Two', base: 1 })).rejects.toMatchObject(refused)
  await expect(api.save({ ...home(wiki, 'New'), body: 'Two', base: 0 })).rejects.toMatchObject(refused)
  await expect(api.comment({ ...at, body: 'Late' })).rejects.toMatchObject(refused)
  await expect(api.restoreVersion({ ...at, number: 1 })).rejects.toMatchObject(refused)
  expect(await s.wikiOf(s.teacher).startWriting(at)).toMatchObject({ writer: null })
})

// ---- Whose wiki

it('in an individual wiki only the student and staff see the pages', async () => {
  const wiki = await s.wiki({ mode: 'individual' })
  const mine = `u${s.student.id}`
  const page = await s.page(wiki, 'Home', 'My diary', s.student, mine)
  expect([page.user_id, page.group_id]).toEqual([s.student.id, null])
  expect((await read(s.student, wiki)).wiki).toMatchObject({ space: mine, spaces: [{ value: mine }], page: { body: 'My diary' } })
  expect((await read(s.classmate, wiki)).wiki).toMatchObject({ space: `u${s.classmate.id}`, page: null })
  await expect(read(s.classmate, wiki, { space: mine })).rejects.toMatchObject(gone)
  await expect(s.wikiOf(s.classmate).save({ ...home(wiki, 'Home', mine), body: 'x', base: 1 })).rejects.toMatchObject(gone)

  const seen = (await read(s.teacher, wiki)).wiki
  expect(seen).toMatchObject({ space: mine, page: { body: 'My diary' } })
  expect(seen?.spaces.map((space) => space.label)).toEqual(['Ada First', 'Ben Second'])
})

it('shows no wiki where there is nobody to have one', async () => {
  const other = await makeScene()
  await other.db.deleteFrom('enrolments').where('user_id', 'in', [other.student.id, other.classmate.id]).execute()
  const wiki = await other.wiki({ mode: 'individual' })
  expect(await other.wikiOf(other.teacher).page({ activityId: wiki.id })).toEqual({ mode: 'individual', wiki: null })
})

it('groups have their own wiki', async () => {
  const wiki = await s.wiki({}, { group_mode: 'separate' })
  const red = await s.make.group({ course_id: s.course.id, name: 'Red' })
  const blue = await s.make.group({ course_id: s.course.id, name: 'Blue' })
  await s.make.groupMember({ group_id: red.id, user_id: s.student.id })
  await s.make.groupMember({ group_id: blue.id, user_id: s.classmate.id })
  const outsider = await s.make.student(s.course)
  const assistant = await s.make.assistant(s.course)
  const inRed = `g${red.id}`

  const page = await s.page(wiki, 'Home', 'Red plan', s.student, inRed)
  expect([page.group_id, page.user_id]).toEqual([red.id, null])
  expect((await read(s.student, wiki)).wiki).toMatchObject({ space: inRed, page: { body: 'Red plan' } })
  expect((await read(s.classmate, wiki)).wiki).toMatchObject({ space: `g${blue.id}`, page: null })
  await expect(read(s.classmate, wiki, { space: inRed })).rejects.toMatchObject(gone)
  for (const user of [outsider, assistant]) expect(await read(user, wiki)).toEqual({ mode: 'collaborative', wiki: null })
  expect(await bodyOf(s.teacher, wiki, { space: inRed })).toBe('Red plan')

  // Others may read now, but not write.
  await s.change(wiki, {}, { group_mode: 'visible' })
  expect((await read(s.classmate, wiki, { space: inRed })).wiki).toMatchObject({ canWrite: false, page: { body: 'Red plan' } })
  await expect(s.wikiOf(s.classmate).comment({ ...home(wiki, 'Home', inRed), body: 'Hi' })).rejects.toMatchObject(refused)
  await expect(s.wikiOf(s.classmate).startWriting(home(wiki, 'Home', inRed))).rejects.toMatchObject(refused)
  expect((await read(outsider, wiki, { space: 'all' })).wiki).toMatchObject({ canWrite: false, page: null })

  // The pages of a group keep it from being deleted, until they are removed.
  expect(await deleteGroup(await s.t.ctxOf(s.teacher), red)).toBe(false)
  await s.wikiOf(s.teacher).removePage({ activityId: wiki.id, space: inRed, pageId: page.id })
  expect(await deleteGroup(await s.t.ctxOf(s.teacher), red)).toBe(true)
  expect((await s.db.selectFrom('wiki_pages').select(['group_id', 'space']).executeTakeFirstOrThrow()).group_id).toBeNull()
})

it('the teacher is told when the group settings hide pages', async () => {
  const wiki = await s.wiki()
  await s.page(wiki, 'Home', 'For everyone')
  const red = await s.make.group({ course_id: s.course.id, name: 'Red' })
  await s.make.groupMember({ group_id: red.id, user_id: s.student.id })
  const hides = async (user: User) => (await read(user, wiki)).wiki?.hidesPages
  expect(await hides(s.teacher)).toBe(false)
  await s.change(wiki, {}, { group_mode: 'separate' })
  expect([await hides(s.teacher), await hides(s.student)]).toEqual([true, false])
  expect(await bodyOf(s.student, wiki)).toBeUndefined()
  // With visible groups everyone may read the shared pages again.
  await s.change(wiki, {}, { group_mode: 'visible' })
  expect(await hides(s.teacher)).toBe(false)
  await s.page(wiki, 'Home', 'Red plan', s.student, `g${red.id}`)
  await s.change(wiki, {}, { group_mode: 'none' })
  expect(await hides(s.teacher)).toBe(true)
})

it('a teacher who tries out the student role only looks', async () => {
  const wiki = await s.wiki()
  const page = await s.page(wiki, 'Home', 'One')
  await startSwitch(await s.t.ctxOf(s.teacher), s.course, 'student')
  expect((await read(s.teacher, wiki)).wiki).toMatchObject({ canWrite: false, staff: false })
  await expect(s.wikiOf(s.teacher).startWriting(home(wiki))).rejects.toMatchObject(refused)
  await expect(s.wikiOf(s.teacher).comment({ ...home(wiki), body: 'x' })).rejects.toMatchObject(refused)
  await expect(s.wikiOf(s.teacher).removePage({ activityId: wiki.id, space: 'all', pageId: page.id })).rejects.toMatchObject(refused)
})

// ---- Comments, history, files, map

it('people comment and remove only their own comments', async () => {
  const wiki = await s.wiki()
  const page = await s.page(wiki, 'Home', 'One')
  const at = home(wiki)
  await expect(s.wikiOf(s.student).comment({ ...at, body: ' ' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(s.wikiOf(s.student).comment({ ...home(wiki, 'Nowhere'), body: 'x' })).rejects.toMatchObject(gone)
  expect(await s.wikiOf(s.student).comment({ ...at, body: 'Good **start**' })).toEqual({ page: 1 })
  const { comments } = await s.wikiOf(s.classmate).comments(at)
  expect(comments).toMatchObject([{ body: 'Good **start**', author: { name: 'Ada First' }, canRemove: false }])
  const commentId = comments[0]?.id ?? 0
  await expect(s.wikiOf(s.classmate).removeComment({ ...at, commentId })).rejects.toMatchObject(refused)
  expect((await s.wikiOf(s.student).comments(at)).comments[0]?.canRemove).toBe(true)
  await s.wikiOf(s.student).removeComment({ ...at, commentId })
  await expect(s.wikiOf(s.student).removeComment({ ...at, commentId })).rejects.toMatchObject(gone)

  for (let n = 0; n < 20; n++) await s.make.wikiComment({ wiki_page_id: page.id, user_id: s.student.id })
  expect(await s.wikiOf(s.classmate).comment({ ...at, body: 'Last' })).toEqual({ page: 2 })
  const last = await s.wikiOf(s.teacher).comments({ ...at, page: 9 })
  expect([last.page, last.total, last.comments.map((one) => one.body)]).toEqual([2, 21, ['Last']])
  await s.wikiOf(s.teacher).removeComment({ ...at, commentId: last.comments[0]?.id ?? 0 })
})

it('the history shows, compares, restores and deletes versions', async () => {
  const wiki = await s.wiki()
  const at = home(wiki)
  const page = await s.page(wiki, 'Home', 'Same\nOld line', s.student)
  await s.page(wiki, 'Home', 'Same\nNew line [[Moon]]', s.classmate)
  const api = s.wikiOf(s.student)
  expect(await api.history(at)).toMatchObject({
    ...{ total: 2, current: 2, page: 1 },
    versions: [
      { number: 2, writer: 'Ben Second' },
      { number: 1, writer: 'Ada First' },
    ],
  })
  expect(await api.versions({ ...at, numbers: [2] })).toMatchObject([{ number: 2, body: 'Same\nNew line [[Moon]]', unwritten: ['moon'] }])
  // The older one always comes first.
  expect((await api.versions({ ...at, numbers: [2, 1] })).map((version) => version.number)).toEqual([1, 2])
  for (const numbers of [[3], [1, 3], [1, 1], [9_999_999_999]]) await expect(api.versions({ ...at, numbers })).rejects.toMatchObject(gone)

  await api.restoreVersion({ ...at, number: 1 })
  expect(await s.texts(page)).toEqual(['Same\nOld line', 'Same\nNew line [[Moon]]', 'Same\nOld line'])
  await expect(api.restoreVersion({ ...at, number: 9_999_999_999 })).rejects.toMatchObject(gone)
  await expect(api.removeVersion({ ...at, number: 2 })).rejects.toMatchObject(refused)
  const staff = s.wikiOf(s.teacher)
  await staff.removeVersion({ ...at, number: 2 })
  await staff.removeVersion({ ...at, number: 1 })
  await expect(staff.removeVersion({ ...at, number: 3 })).rejects.toMatchObject(clash('This is the only version. Remove the page instead.'))
  expect(await staff.history(at)).toMatchObject({ total: 1, current: 3 })
  expect(await s.events('wiki.version_deleted')).toEqual([
    { title: 'Home', version: 2 },
    { title: 'Home', version: 1 },
  ])
})

it('two people who delete the last two versions at the same moment leave one', async () => {
  const wiki = await s.wiki()
  await s.page(wiki, 'Home', 'One')
  await s.page(wiki, 'Home', 'Two')
  const both = await Promise.allSettled([1, 2].map((number) => s.wikiOf(s.teacher).removeVersion({ ...home(wiki), number })))
  expect(both.map((one) => one.status).toSorted()).toEqual(['fulfilled', 'rejected'])
  expect(await s.rows('wiki_versions')).toBe(1)
})

it('reaches nothing through another wiki', async () => {
  const [wiki, other] = [await s.wiki(), await s.wiki()]
  await s.page(wiki, 'Home', 'One')
  const foreign = await s.page(other, 'Home', 'Other')
  await s.page(other, 'Home', 'Other again')
  const comment = await s.make.wikiComment({ wiki_page_id: foreign.id })
  const file = await s.make.file({ attachable_type: 'wiki_page', attachable_id: foreign.id, collection: 'content' })
  const [api, at] = [s.wikiOf(s.teacher), home(wiki)]
  const calls = [
    api.versions({ ...at, numbers: [2] }),
    api.versions({ ...at, numbers: [1, 2] }),
    api.restoreVersion({ ...at, number: 2 }),
    api.removeVersion({ ...at, number: 2 }),
    api.removeComment({ ...at, commentId: comment.id }),
    api.removeFile({ ...at, fileId: file.id }),
    api.removePage({ activityId: wiki.id, space: 'all', pageId: foreign.id }),
    api.restorePage({ activityId: wiki.id, space: 'all', pageId: foreign.id }),
  ]
  for (const call of await Promise.allSettled(calls)) expect(call).toMatchObject({ status: 'rejected', reason: gone })
})

it('files belong to a page and follow its readers', async () => {
  const wiki = await s.wiki({ mode: 'individual' })
  const at = home(wiki, 'Home', `u${s.student.id}`)
  await s.page(wiki, 'Home', 'One', s.student, at.space)
  const [api, http] = [s.wikiOf(s.student), s.t.http(s.student)]
  await expect(api.addFiles({ ...at, uploads: [] })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  await expect(api.addFiles({ ...at, uploads: [await http.upload('virus.exe', 'x')] })).rejects.toMatchObject({ cause: { fields: { uploads: expect.any(String) } } })
  await api.addFiles({ ...at, uploads: [await http.upload('notes.txt', 'Leaf notes'), await http.upload('b.txt', 'B')] })
  const { files } = await api.files(at)
  expect(files).toMatchObject([
    { name: 'b.txt', by: 'Ada First', canRemove: true },
    { name: 'notes.txt', by: 'Ada First', canRemove: true },
  ])
  const [file] = files
  const status = async (user: User) => (await s.t.http(user).get(file?.url ?? '')).statusCode
  expect([await status(s.student), await status(s.teacher), await status(s.classmate)]).toEqual([200, 200, 404])
  await expect(s.wikiOf(s.classmate).removeFile({ ...at, fileId: file?.id ?? 0 })).rejects.toMatchObject(gone)
  await api.removeFile({ ...at, fileId: file?.id ?? 0 })
  expect(await s.rows('files')).toBe(1)
})

it('the map lists pages, links, orphans and the tree', async () => {
  await s.t.at('2026-01-05 09:00')
  const wiki = await s.wiki()
  await s.page(wiki, 'Home', '[[Rivers]] [[Lakes]]')
  await s.t.at('2026-01-05 09:01')
  await s.page(wiki, 'Rivers', '[[Home]] [[2024]]', s.student)
  await s.t.at('2026-01-05 09:02')
  await s.page(wiki, 'Lost island', '[[Lost island]]')
  const map = (map: string, title = 'Home') => s.wikiOf(s.student).map({ ...home(wiki, title), map: map as 'list' })
  const titles = async (kind: string) => (await map(kind)).items.map((item) => item.title)

  expect(await titles('list')).toEqual(['Home', 'Lost island', 'Rivers'])
  expect((await map('index')).items.map((item) => [item.title, item.level, item.written])).toEqual([
    ['Home', 1, true],
    ['Rivers', 2, true],
    ['2024', 3, false],
    ['Lakes', 2, false],
  ])
  expect(await titles('orphaned')).toEqual(['Lost island'])
  const links = await map('links')
  expect([links.items.map((item) => item.title), links.linkedFrom.map((item) => item.title)]).toEqual([['Rivers', 'Lakes'], ['Rivers']])
  expect(await titles('mine')).toEqual(['Rivers'])
  expect(await titles('updated')).toEqual(['Lost island', 'Rivers', 'Home'])
  expect((await map('updated')).items[0]?.change).toMatchObject({ by: 'Tara Teacher' })
  expect(await map('nonsense')).toMatchObject({ map: 'list' })

  // Without a first page there is nothing to start from.
  const { pages } = await s.wikiOf(s.teacher).administration({ activityId: wiki.id, space: 'all' })
  await s.wikiOf(s.teacher).removePage({ activityId: wiki.id, space: 'all', pageId: pages.find((page) => page.title === 'Home')?.id ?? 0 })
  expect(await map('index', 'Nowhere')).toMatchObject({ hasPages: true, items: [] })
})

// ---- Staff

it('staff remove and restore pages', async () => {
  const wiki = await s.wiki()
  const page = await s.page(wiki, 'Home', 'Rude words', s.student)
  const at = { activityId: wiki.id, space: 'all' }
  await expect(s.wikiOf(s.student).removePage({ ...at, pageId: page.id })).rejects.toMatchObject(refused)
  await expect(s.wikiOf(s.student).administration(at)).rejects.toMatchObject(refused)
  const api = s.wikiOf(s.teacher)
  await api.removePage({ ...at, pageId: page.id })
  expect(await api.administration(at)).toMatchObject({ pages: [], removed: [{ id: page.id, title: 'Home' }] })
  expect((await read(s.student, wiki)).wiki?.page).toBeNull()

  const fresh = await s.page(wiki, 'Home', 'Better', s.student)
  expect(await s.texts(fresh)).toEqual(['Better'])
  await expect(api.restorePage({ ...at, pageId: page.id })).rejects.toMatchObject(clash('A page called "Home" exists already. Remove that one first.'))
  await api.removePage({ ...at, pageId: fresh.id })
  await api.restorePage({ ...at, pageId: page.id })
  expect(await bodyOf(s.student, wiki)).toBe('Rude words')
  expect(await api.administration(at)).toMatchObject({ pages: [{ title: 'Home', number: 1, writer: 'Ada First' }], removed: [{ id: fresh.id }] })
})

it('a reset clears everything and a copy starts empty', async () => {
  const wiki = await s.wiki({ first_page: 'Start' })
  const page = await s.page(wiki, 'Start', 'One')
  await s.wikiOf(s.student).comment({ ...home(wiki, 'Start'), body: 'Hi' })
  await s.wikiOf(s.teacher).addFiles({ ...home(wiki, 'Start'), uploads: [await s.t.http(s.teacher).upload('leaf.txt', 'x')] })
  await s.wikiOf(s.teacher).removePage({ activityId: wiki.id, space: 'all', pageId: page.id })
  await s.page(wiki, 'Start', 'Two')

  const copy = await duplicateActivity(await s.t.ctxOf(s.teacher), wiki)
  expect((await read(s.teacher, copy)).wiki).toMatchObject({ firstPage: 'Start', page: null })
  await activityType('wiki').reset(s.t.ctx, wiki)
  for (const table of ['wiki_pages', 'wiki_versions', 'wiki_comments', 'files'] as const) expect([table, await s.rows(table)]).toEqual([table, 0])
})
