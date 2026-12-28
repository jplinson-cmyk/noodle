import { beforeEach, describe, expect, test } from 'vitest'
import { makeScene, type Scene } from './scene.ts'

let s: Scene
let e: Awaited<ReturnType<Scene['t']['everybody']>>
beforeEach(async () => {
  s = await makeScene()
  e = await s.t.everybody(s.course)
})

const all = { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
const staff = { ...all, student: 403, otherStudent: 403 } as const
const teachers = { ...staff, assistant: 403 } as const

describe('a glossary', () => {
  let words: { id: number }
  let entry: { activityId: number; id: number }
  beforeEach(async () => {
    words = await s.glossary({ allows_comments: true, allows_duplicates: true, approves_by_default: false })
    entry = { activityId: words.id, id: await s.entry(words, 'Coral', e.student) }
  })
  // The entry of the first student, which still waits.
  const waiting = { ...all, otherStudent: 404 } as const

  test('reading', async () => {
    const here = { activityId: words.id }
    await e.expectRights((api) => api.knowledge.glossary.list(here), all)
    await e.expectRights((api) => api.knowledge.glossary.words({ courseId: s.course.id }), all)
    await e.expectRights((api) => api.knowledge.glossary.print(here), all)
    await e.expectRights((api) => api.knowledge.glossary.entry(entry), waiting)
  })

  test('writing', async () => {
    const here = { activityId: words.id }
    await e.expectRights((api) => api.knowledge.glossary.form({ ...here, id: null }), all)
    await e.expectRights((api) => api.knowledge.glossary.save(s.entryInput(words.id, 'Reef')), all)
    await e.expectRights((api) => api.knowledge.glossary.form(entry), waiting)
    await e.expectRights((api) => api.knowledge.glossary.save({ ...s.entryInput(words.id, 'Coral'), id: entry.id }), waiting)
    // What staff save is approved, so everybody sees it from here on.
    await e.expectRights((api) => api.knowledge.glossary.approve({ ...entry, on: true }), staff)
    await e.expectRights((api) => api.knowledge.glossary.form(entry), { ...all, otherStudent: 403 })
    await e.expectRights((api) => api.knowledge.glossary.comment({ ...entry, body: 'Nice' }), all)
    const comment = (user: { id: number }) => async () => (await s.make.glossaryComment({ glossary_entry_id: entry.id, user_id: user.id })).id
    const remove = (id: () => Promise<number>) => async (api: ReturnType<typeof s.t.as>) => api.knowledge.glossary.removeComment({ ...entry, commentId: await id() })
    await e.expectRights(remove(comment(e.teacher)), staff)
    await e.expectRights(remove(comment(e.student)), { ...all, otherStudent: 403 })
    const file = async () => (await s.make.file({ attachable_type: 'glossary_entry', attachable_id: entry.id, collection: 'work', uploaded_by: e.student.id })).id
    await e.expectRights(async (api) => api.knowledge.glossary.removeFile({ ...entry, fileId: await file() }), { ...all, otherStudent: 403 })
    const another = async () => (await s.make.glossaryEntry({ activity_id: words.id, user_id: e.student.id, is_approved: true })).id
    await e.expectRights(async (api) => api.knowledge.glossary.remove({ ...entry, id: await another() }), { ...all, otherStudent: 403 })
  })

  test('categories and the spreadsheet are for teachers', async () => {
    const here = { activityId: words.id }
    let n = 0
    const category = async () => (await s.make.glossaryCategory({ activity_id: words.id, name: `Old ${++n}` })).id
    await e.expectRights((api) => api.knowledge.glossary.categories(here), teachers)
    await e.expectRights((api) => api.knowledge.glossary.saveCategory({ ...here, id: null, name: `New ${++n}` }), teachers)
    await e.expectRights(async (api) => api.knowledge.glossary.saveCategory({ ...here, id: await category(), name: `Name ${++n}` }), teachers)
    await e.expectRights(async (api) => api.knowledge.glossary.removeCategory({ ...here, id: await category() }), teachers)
    await e.expectRights(
      async (api, person) => api.knowledge.glossary.importEntries({ ...here, csv: person ? await s.t.http(person).upload('a.csv', 'concept,definition\nOwl,Bird') : '' }),
      teachers,
    )
    await e.expectRights((_, person) => s.t.http(person).get(`/activities/${words.id}/glossary/export`), teachers)
  })
})

describe('a wiki of a group', () => {
  let wiki: { id: number }
  let at: { activityId: number; space: string; title: string }
  let page: { id: number }
  // Another group's wiki does not exist for a student.
  const readers = { ...all, otherStudent: 404 } as const
  beforeEach(async () => {
    wiki = await s.wiki()
    at = { activityId: wiki.id, space: `g${e.group.id}`, title: 'Home' }
    page = await s.page(wiki, 'Home', 'One', e.student, at.space)
    await s.page(wiki, 'Home', 'Two', e.student, at.space)
  })

  test('reading', async () => {
    await e.expectRights((api) => api.knowledge.wiki.page({ activityId: wiki.id }), all)
    await e.expectRights((api) => api.knowledge.wiki.page(at), readers)
    await e.expectRights((api) => api.knowledge.wiki.map(at), readers)
    await e.expectRights((api) => api.knowledge.wiki.history(at), readers)
    await e.expectRights((api) => api.knowledge.wiki.versions({ ...at, numbers: [1, 2] }), readers)
    await e.expectRights((api) => api.knowledge.wiki.comments(at), readers)
    await e.expectRights((api) => api.knowledge.wiki.files(at), readers)
  })

  test('writing', async () => {
    let base = 2
    await e.expectRights((api) => api.knowledge.wiki.startWriting(at), readers)
    await e.expectRights((api) => api.knowledge.wiki.keepWriting(at), readers)
    await e.expectRights((api) => api.knowledge.wiki.stopWriting(at), readers)
    // Nobody writes any more, or a save would be refused for that reason.
    await s.db.updateTable('wiki_pages').set({ locked_by: null }).execute()
    await e.expectRights(async (api) => {
      await api.knowledge.wiki.save({ ...at, body: `Text ${base}`, base })
      base++
    }, readers)
    await e.expectRights((api, _, role) => api.knowledge.wiki.save({ ...at, title: `Page of ${role}`, body: 'New', base: 0 }), readers)
    await e.expectRights((api) => api.knowledge.wiki.restoreVersion({ ...at, number: 1 }), readers)
    await e.expectRights((api) => api.knowledge.wiki.comment({ ...at, body: 'Nice' }), readers)
    await e.expectRights(async (api, person) => api.knowledge.wiki.addFiles({ ...at, uploads: [person ? await s.t.http(person).upload('a.txt', 'x') : ''] }), readers)
    const comment = (user: { id: number }) => async () => (await s.make.wikiComment({ wiki_page_id: page.id, user_id: user.id })).id
    const remove = (id: () => Promise<number>) => async (api: ReturnType<typeof s.t.as>) => api.knowledge.wiki.removeComment({ ...at, commentId: await id() })
    await e.expectRights(remove(comment(e.teacher)), { ...staff, otherStudent: 404 })
    await e.expectRights(remove(comment(e.student)), readers)
    const file = (user: { id: number }) => async () => (await s.make.file({ attachable_type: 'wiki_page', attachable_id: page.id, collection: 'content', uploaded_by: user.id })).id
    const removeFile = (id: () => Promise<number>) => async (api: ReturnType<typeof s.t.as>) => api.knowledge.wiki.removeFile({ ...at, fileId: await id() })
    await e.expectRights(removeFile(file(e.teacher)), { ...staff, otherStudent: 404 })
    await e.expectRights(removeFile(file(e.student)), readers)
  })

  test('looking after it is for staff', async () => {
    const here = { activityId: wiki.id, space: at.space }
    const hidden = { ...staff, otherStudent: 404 } as const
    let number = 10
    await e.expectRights((api) => api.knowledge.wiki.administration(here), hidden)
    await e.expectRights((api) => api.knowledge.wiki.startWriting({ ...at, force: true }), hidden)
    await e.expectRights(async (api) => {
      await s.make.wikiVersion({ wiki_page_id: page.id, number: ++number })
      return api.knowledge.wiki.removeVersion({ ...at, number })
    }, hidden)
    const extra = async (deleted_at: Date | null) => {
      const { id } = await s.make.wikiPage({ activity_id: wiki.id, space: at.space, group_id: e.group.id, title: `Page ${++number}`, title_key: `page ${number}`, deleted_at })
      await s.make.wikiVersion({ wiki_page_id: id, number: 1 })
      return id
    }
    await e.expectRights(async (api) => api.knowledge.wiki.removePage({ ...here, pageId: await extra(null) }), hidden)
    await e.expectRights(async (api) => api.knowledge.wiki.restorePage({ ...here, pageId: await extra(new Date()) }), hidden)
    await e.expectRights((api) => api.knowledge.wiki.isStarted({ activityId: wiki.id }), teachers)
  })

  test('a hidden wiki does not exist for students', async () => {
    await s.db.updateTable('activities').set({ is_visible: false }).where('id', '=', wiki.id).execute()
    await e.expectRights((api) => api.knowledge.wiki.page({ activityId: wiki.id }), { ...all, student: 404, otherStudent: 404 })
    expect(await s.rows('wiki_pages')).toBe(1)
  })
})
