import { beforeEach, expect, test } from 'vitest'
import { preferences } from '../../server/core/preferences.ts'
import { settings } from '../../server/core/settings.ts'
import { homeRouter } from '../../server/modules/home/router.ts'
import { activityVisited, courseVisited } from '../../server/modules/home/visits.ts'
import { type Kit, makeKit, type Row } from '../kit/index.ts'

let t: Kit
beforeEach(async () => {
  t = await makeKit()
})

const layout = async (user: Row<'users'>) => {
  const { main, side, available } = await t.as(user).home.dashboard()
  return { main: main.map((block) => block.type), side: side.map((block) => block.type), available: available.map((block) => block.key) }
}
const notFound = { code: 'NOT_FOUND' }

test('all but the front page asks who you are first', async () => {
  for (const name of Object.keys(homeRouter._def.procedures).filter((one) => one !== 'front')) {
    const call = (t.as(null).home as unknown as Record<string, (input: object) => Promise<unknown>>)[name]
    await expect(call?.({}), name).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  }
})

test('blocks are added, moved, removed and put back', async () => {
  const [me, other] = [await t.make.user(), await t.make.user()]
  const home = t.as(me).home
  const start = await layout(me)
  expect(start).toMatchObject({ main: ['timeline', 'recent', 'courses'], side: ['calendar', 'upcoming'] })
  expect(start.available).toEqual(expect.arrayContaining(['badges', 'files', 'text']))
  expect(start.available).not.toContain('timeline')

  await home.placeBlock({ key: 'timeline', region: 'main', position: 1 })
  expect((await layout(me)).main).toEqual(['recent', 'timeline', 'courses'])
  await home.placeBlock({ key: 'timeline', region: 'side', position: 1 })
  expect(await layout(me)).toMatchObject({ main: ['recent', 'courses'], side: ['calendar', 'timeline', 'upcoming'] })
  await home.removeBlock({ key: 'recent' })
  await home.addBlock({ type: 'text' })
  await home.addBlock({ type: 'text' })
  await home.addBlock({ type: 'badges' })
  expect((await layout(me)).main).toEqual(['courses', 'text', 'text', 'badges'])
  expect((await layout(me)).available).toEqual(expect.arrayContaining(['recent', 'text']))

  await expect(home.addBlock({ type: 'badges' })).rejects.toThrow('on your Dashboard already')
  // A new one goes to the end, however many others are gone.
  for (const key of ['calendar', 'timeline', 'upcoming']) await home.removeBlock({ key })
  await home.addBlock({ type: 'files' })
  expect((await layout(me)).main).toEqual(['courses', 'text', 'text', 'badges', 'files'])
  await expect(home.addBlock({ type: 'none' })).rejects.toThrow()
  await expect(home.removeBlock({ key: 'recent' })).rejects.toMatchObject(notFound)
  expect(await layout(other)).toEqual(start)

  await home.resetDashboard()
  expect(await layout(me)).toEqual(start)
  expect(await t.db.selectFrom('dashboard_blocks').selectAll().execute()).toEqual([])
})

test('every block may go, and the first changes of two windows do not double them', async () => {
  const me = await t.make.user()
  const home = t.as(me).home
  await Promise.all([home.removeBlock({ key: 'timeline' }), home.removeBlock({ key: 'recent' }), home.placeBlock({ key: 'calendar', region: 'main', position: 0 })])
  expect(await layout(me)).toMatchObject({ main: ['calendar', 'courses'], side: ['upcoming'] })
  for (const key of ['calendar', 'courses', 'upcoming']) await home.removeBlock({ key })
  expect(await layout(me)).toMatchObject({ main: [], side: [] })
})

test('a text block belongs to one person', async () => {
  const [me, other] = [await t.make.user(), await t.make.user()]
  await t.as(me).home.addBlock({ type: 'text' })
  const block = (await t.as(me).home.dashboard()).main.at(-1)
  expect(block).toMatchObject({ type: 'text', label: 'Text', text: { title: '', body: '' } })
  const key = block?.key ?? ''

  await t.as(me).home.writeText({ key, title: 'My notes', body: '**Swim**' })
  expect((await t.as(me).home.dashboard()).main.at(-1)).toMatchObject({ label: 'My notes', text: { title: 'My notes', body: '**Swim**' } })
  await expect(t.as(me).home.writeText({ key: 'courses', title: '', body: '' })).rejects.toMatchObject(notFound)
  await expect(t.as(me).home.writeText({ key, title: 'x'.repeat(101), body: '' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })

  const theirs = t.as(other).home
  await expect(theirs.writeText({ key, title: 'Mine', body: '' })).rejects.toMatchObject(notFound)
  await expect(theirs.removeBlock({ key })).rejects.toMatchObject(notFound)
  await expect(theirs.placeBlock({ key, region: 'side', position: 0 })).rejects.toMatchObject(notFound)
  // The block of a plugin that is turned off is left out and stays where it was.
  await t.make.dashboardBlock({ user_id: me.id, type: 'plugin-gone' })
  expect((await layout(me)).main).not.toContain('plugin-gone')
})

test('courses can be starred, removed from view, searched and sorted, and the choice stays', async () => {
  const [reef, kelp, draft] = [
    await t.make.course({ title: 'Reef studies', code: 'REEF1' }),
    await t.make.course({ title: 'Kelp studies' }),
    await t.make.course({ title: 'Draft', is_published: false }),
  ]
  const student = await t.make.student(reef)
  for (const course of [kelp, draft]) await t.make.enrolment({ course_id: course.id, user_id: student.id })
  const home = t.as(student).home
  const titles = async (search = '') => (await home.courses({ search, page: 1 })).courses.map((course) => course.title)
  expect(await titles()).toEqual(['Kelp studies', 'Reef studies'])

  await home.flagCourse({ courseId: reef.id, starred: true })
  await home.chooseCourses({ filter: 'starred' })
  expect(await titles()).toEqual(['Reef studies'])
  await home.chooseCourses({ filter: 'all' })
  await home.flagCourse({ courseId: reef.id, hidden: true })
  expect(await titles()).toEqual(['Kelp studies'])
  await home.chooseCourses({ filter: 'hidden' })
  expect((await home.courses({ search: '', page: 1 })).courses).toMatchObject([{ title: 'Reef studies', starred: true, hidden: true }])
  await home.flagCourse({ courseId: reef.id, hidden: false })
  await home.chooseCourses({ filter: 'all', layout: 'summary' })
  expect([await titles('REEF'), await titles('whale')]).toEqual([['Reef studies'], []])

  await courseVisited(await t.ctxOf(student), reef.id)
  expect(await titles()).toEqual(['Reef studies', 'Kelp studies'])
  await home.chooseCourses({ sort: 'title' })
  expect(await titles()).toEqual(['Kelp studies', 'Reef studies'])
  const { chosen, courses } = await home.courses({ search: '', page: 1 })
  expect(chosen).toEqual({ filter: 'all', sort: 'title', layout: 'summary', size: '12' })
  expect(courses[0]?.summary).toContain('A short course')

  await expect(home.flagCourse({ courseId: (await t.make.course()).id, starred: true })).rejects.toMatchObject(notFound)
  await expect(home.flagCourse({ courseId: draft.id, starred: true })).rejects.toMatchObject(notFound)
  await expect(home.chooseCourses({ filter: 'nonsense' as 'all' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

test('filters go by the dates of a course, and long lists have pages', async () => {
  await t.at('2026-03-10 08:00:00')
  const student = await t.make.user()
  const enrol = async (title: string, more: object = {}) => t.make.enrolment({ user_id: student.id, course_id: (await t.make.course({ title, ...more })).id })
  await enrol('Now', { starts_at: new Date('2026-03-01T00:00:00Z'), ends_at: new Date('2026-04-01T00:00:00Z') })
  await enrol('Later', { starts_at: new Date('2026-04-01T00:00:00Z') })
  await enrol('Before', { ends_at: new Date('2026-03-01T00:00:00Z') })
  const home = t.as(student).home
  const found = async () => (await home.courses({ search: '', page: 1 })).courses.map((course) => course.title)
  const byFilter: Record<string, string[]> = {}
  for (const filter of ['inprogress', 'future', 'past'] as const) {
    await home.chooseCourses({ filter })
    byFilter[filter] = await found()
  }
  expect(byFilter).toEqual({ inprogress: ['Now'], future: ['Later'], past: ['Before'] })

  await home.chooseCourses({ filter: 'all', sort: 'title' })
  for (let i = 10; i < 20; i++) await enrol(`Unit ${i}`)
  expect(await found()).toHaveLength(12)
  expect(await home.courses({ search: '', page: 2 })).toMatchObject({ total: 13, page: 2, perPage: 12, courses: [{ title: 'Unit 19' }] })
  // A page that is gone is the last one.
  expect((await home.courses({ search: '', page: 9 })).page).toBe(2)
  await home.chooseCourses({ size: 'all' })
  expect(await found()).toHaveLength(13)
})

test('progress counts only what is tracked, and only for students', async () => {
  const course = await t.make.course()
  const [student, teacher] = [await t.make.student(course), await t.make.teacher(course)]
  const percent = async (user: Row<'users'>) => (await t.as(user).home.courses({ search: '', page: 1 })).courses[0]?.percent
  await t.make.page({ course_id: course.id })
  expect(await percent(student)).toBeNull()
  const done = await t.make.page({ course_id: course.id, completion_rule: 'viewed' })
  await t.make.page({ course_id: course.id, completion_rule: 'viewed' })
  await t.make.activityCompletion({ activity_id: done.id, user_id: student.id })
  expect([await percent(student), await percent(teacher)]).toEqual([50, null])
})

test('visits show in the recent items while the person may see them', async () => {
  const course = await t.make.course({ title: 'Marine biology' })
  const student = await t.make.student(course)
  const [first, second, third] = [
    await t.make.page({ course_id: course.id, title: 'Tides' }),
    await t.make.quiz({ course_id: course.id, title: 'Quiz' }),
    await t.make.page({ course_id: course.id, title: 'Waves' }),
  ]
  await t.at('2026-03-10 08:00:00')
  for (const [minute, activity] of [first, second, third, first].entries()) {
    await t.at(`2026-03-10 08:0${minute}:00`)
    await activityVisited(await t.ctxOf(student), activity)
  }
  const recent = async () => (await t.as(student).home.recent()).map((row) => row.title)
  expect(await recent()).toEqual(['Tides', 'Waves', 'Quiz'])
  expect((await t.as(student).home.recent())[0]).toMatchObject({ id: first.id, course: 'Marine biology' })
  await t.db.updateTable('activities').set({ is_visible: false }).where('id', '=', third.id).execute()
  expect(await recent()).toEqual(['Tides', 'Quiz'])
  await t.db.updateTable('enrolments').set({ status: 'suspended' }).execute()
  expect(await recent()).toEqual([])
})

test('a preference keeps its type and belongs to one person', async () => {
  const [me, other] = [await t.make.user(), await t.make.user()]
  for (const value of [false, ['a', 'b'], ['c']]) {
    await preferences.set(t.ctx, me.id, 'x.choice', value)
    expect(await preferences.get(t.ctx, me.id, 'x.choice', 'nothing')).toEqual(value)
  }
  expect(await preferences.get(t.ctx, other.id, 'x.choice', 'nothing')).toBe('nothing')
})

test('a visit counts when the person may see the page', async () => {
  const course = await t.make.course()
  const [student, stranger] = [await t.make.student(course), await t.make.user()]
  const [open, hidden] = [await t.make.page({ course_id: course.id }), await t.make.page({ course_id: course.id, is_visible: false })]
  for (const user of [student, stranger]) for (const activityId of [open.id, hidden.id, null]) await t.as(user).people.visit({ courseId: course.id, activityId })
  expect(await t.db.selectFrom('recent_items').select(['user_id', 'activity_id']).execute()).toEqual([{ user_id: student.id, activity_id: open.id }])
  expect(await t.db.selectFrom('course_user_flags').select('user_id').execute()).toEqual([{ user_id: student.id }])
})

test('the small blocks show only your own badges and files', async () => {
  const [me, other] = [await t.make.user(), await t.make.user()]
  const badge = await t.make.badge({ name: 'Diver' })
  const award = await t.make.badgeAward({ badge_id: badge.id, user_id: me.id })
  await t.make.file({ attachable_type: 'user', attachable_id: me.id, collection: 'private', name: 'mine.pdf' })
  expect(await t.as(me).home.badges()).toEqual([{ hash: award.hash, name: 'Diver', image: null }])
  expect((await t.as(me).home.latestFiles()).map((file) => file.name)).toEqual(['mine.pdf'])
  expect([await t.as(other).home.badges(), await t.as(other).home.latestFiles()]).toEqual([[], []])
})

test('only who may make courses gets the button, and a site can turn the page off', async () => {
  const course = await t.make.course()
  const may = async (user: Row<'users'>) => (await t.as(user).home.myCourses()).canCreate
  expect([await may(await t.make.manager()), await may(await t.make.teacher(course)), await may(await t.make.student(course)), await may(await t.make.user())]).toEqual([
    true,
    false,
    false,
    false,
  ])
  await settings.change(t.ctx, { my_courses_enabled: false })
  await expect(t.as(await t.make.manager()).home.myCourses()).rejects.toMatchObject(notFound)
})

test('the front page shows the parts that the site chose, and open courses only', async () => {
  const biology = await t.make.category({ name: 'Biology' })
  const inside = await t.make.category({ name: 'Sea', parent_id: biology.id })
  const hidden = await t.make.category({ name: 'Hidden', visible: false })
  await t.make.category({ name: 'Inside hidden', parent_id: hidden.id })
  await t.make.course({ title: 'Open', category_id: inside.id, self_enrolment: true, summary: '**Read** <script>x</script> [here](https://example.com)' })
  await t.make.course({ title: 'Closed', category_id: inside.id, self_enrolment: false })
  await t.make.course({ title: 'Draft', category_id: inside.id, self_enrolment: true, is_published: false })
  const person = await t.make.user()

  const front = await t.as(null).home.front({ page: 1 })
  expect(front).toMatchObject({ parts: ['summary', 'courses'], categories: [], courses: { total: 1, rows: [{ title: 'Open', category: 'Sea' }] } })
  expect(front?.courses?.rows[0]?.summary).toBe('Read here')

  await settings.change(t.ctx, { front_items_user: ['categories'], front_category_depth: 2 })
  expect((await t.as(person).home.front({ page: 1 }))?.categories).toEqual([
    { id: biology.id, name: 'Biology', depth: 0, courses: 0 },
    { id: inside.id, name: 'Sea', depth: 1, courses: 1 },
  ])
  expect((await t.as(null).home.front({ page: 1 }))?.parts).toEqual(['summary', 'courses'])

  await settings.change(t.ctx, { force_login: true })
  expect(await t.as(null).home.front({ page: 1 })).toBeNull()
  expect((await t.as(person).home.front({ page: 1 }))?.parts).toEqual(['categories'])
})
