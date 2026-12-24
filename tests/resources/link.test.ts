import { beforeEach, expect, test } from 'vitest'
import { embedUrl } from '../../shared/resources.ts'
import { makeScene, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const link = (display: string, url = 'https://example.com/moon') => ({ url, display })
const open = ({ id }: { id: number }, person = s.student) => s.t.http(person).get(`/activities/${id}/open`)
const onCoursePage = async (person = s.student) =>
  (await s.t.as(person).content.course({ courseId: s.course.id })).sections.flatMap((section) => section.activities.map((activity) => activity.link))

test('an address is one of a website', async () => {
  for (const url of ['', 'example', 'javascript:alert(1)', 'data:text/html,x', 'ftp://example.com', 'https:example.com']) {
    await expect(s.add('link', link('auto', url)), url).rejects.toMatchObject({ cause: { fields: { 'settings.url': expect.any(String) } } })
  }
  await expect(s.add('link', link('auto', `https://example.com/${'a'.repeat(2048)}`))).rejects.toMatchObject(wrong({ 'settings.url': 'Use at most 2048 characters.' }))
  await expect(s.add('link', link('elsewhere'))).rejects.toMatchObject({ cause: { fields: { 'settings.display': expect.any(String) } } })
})

test('the course page opens a link at once, unless it is shown inside its own page', async () => {
  const [auto, same, embed] = [await s.add('link', link('auto')), await s.add('link', link('open')), await s.add('link', link('embed'))]
  expect(await onCoursePage()).toEqual([
    { url: `/activities/${auto.id}/open`, isPage: false, newTab: true },
    { url: `/activities/${same.id}/open`, isPage: false, newTab: false },
    { url: `/activities/${embed.id}`, isPage: true, newTab: false },
  ])
  expect((await open(auto)).headers.location).toBe('https://example.com/moon')
  expect((await open(embed)).headers.location).toBe(`/activities/${embed.id}`)
  expect(await s.t.as(s.student).resources.link({ activityId: embed.id })).toEqual({
    link: { url: 'https://example.com/moon', display: 'embed', embedUrl: 'https://example.com/moon' },
  })
})

test('opening a link counts as viewing it', async () => {
  const activity = await s.add('link', link('auto'), { completion_rule: 'viewed' })
  await open(activity)
  expect(await s.t.db.selectFrom('activity_completions').select(['activity_id', 'user_id']).execute()).toEqual([{ activity_id: activity.id, user_id: s.student.id }])
})

test('who may open a link', async () => {
  const { id } = await s.add('link', link('auto'))
  const members = { assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const ask = (_: unknown, person: Parameters<typeof s.t.http>[0]) => s.t.http(person).get(`/activities/${id}/open`)
  await s.expectRights(ask, { guest: 'login', stranger: 404, student: 'ok', otherStudent: 'ok', ...members })
  await s.t.db
    .updateTable('activities')
    .set({ opens_at: new Date(Date.now() + 60_000) })
    .where('id', '=', id)
    .execute()
  await s.expectRights(ask, { guest: 'login', stranger: 404, student: 403, otherStudent: 403, ...members })
})

test('an address that never went through the form leads nowhere', async () => {
  const activity = await s.t.make.link({ course_id: s.course.id }, { url: 'javascript:alert(1)' })
  expect((await open(activity)).headers.location).toBe(`/activities/${activity.id}`)
  expect(await s.t.as(s.student).resources.link({ activityId: activity.id })).toEqual({ link: null })
})

test('a video of YouTube is shown under its address for that', () => {
  const shown = 'https://www.youtube-nocookie.com/embed/abcdefghijk'
  for (const url of ['https://www.youtube.com/watch?v=abcdefghijk&t=5', 'https://youtu.be/abcdefghijk', 'https://m.youtube.com/shorts/abcdefghijk'])
    expect(embedUrl(url)).toBe(shown)
  expect(embedUrl('https://example.com/?u=https://youtu.be/abcdefghijk')).toBe('https://example.com/?u=https://youtu.be/abcdefghijk')
})
