import { beforeEach, expect, test } from 'vitest'
import { files } from '../../server/core/files.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { makeScene, png, type Scene, status, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const settings = (given: Record<string, unknown> = {}) => ({ image: null, image_alt: '', media: null, remove_media: false, ...given })
const send = (name: string, content: string | Buffer) => s.t.http(s.teacher).upload(name, content)
const add = (intro: string | null, given = {}, activity = {}) => s.add('label', settings(given), { title: '', intro, ...activity })
const change = (activity: { id: number }, intro: string | null, given = {}) =>
  s.t.as(s.teacher).content.change({ activityId: activity.id, ...s.form(settings(given), { title: '', intro }) })
const shown = async (person = s.student) => (await s.t.as(person).resources.onCoursePage({ courseId: s.course.id })).labels

test('its text, picture and recording stand on the course page', async () => {
  const activity = await add('Listen to the **sea**.', { image: await send('sea.png', png), image_alt: 'Waves', media: await send('sea.mp3', 'ID3 waves') })
  const [picture] = await files.of(s.t.ctx, 'activity', activity.id, 'content')
  expect(await shown()).toEqual([
    {
      id: activity.id,
      title: 'Listen to the sea.',
      text: `Listen to the **sea**.\n\n![Waves](/files/${picture?.id})`,
      media: [expect.objectContaining({ name: 'sea.mp3', kind: 'audio' })],
    },
  ])

  await change(activity, 'Quiet now.', { remove_media: true })
  expect(await shown()).toEqual([expect.objectContaining({ text: 'Quiet now.', media: [] })])
  expect(await files.of(s.t.ctx, 'activity', activity.id)).toEqual([])
})

test('a new recording takes the place of the old one', async () => {
  const activity = await add(null, { media: await send('one.mp3', 'ID3 one') })
  expect(activity).toMatchObject({ intro: null, title: 'Text and media area' })
  await change(activity, null)
  await change(activity, null, { media: await send('two.mp3', 'ID3 two') })
  expect((await shown()).map((label) => label.media.map((file) => file.name))).toEqual([['two.mp3']])
  expect((await s.t.as(s.teacher).resources.settingsForm({ courseId: s.course.id, activityId: activity.id })).files).toEqual([expect.objectContaining({ name: 'two.mp3' })])
})

test('it needs a text, a picture or a recording', async () => {
  const empty = wrong({ intro: 'Write some text, or add a picture or recording.' })
  await expect(add(null)).rejects.toMatchObject(empty)
  await expect(add('  ')).rejects.toMatchObject(empty)
  await expect(add('Text', { media: await send('notes.txt', 'no sound') })).rejects.toMatchObject({ cause: { fields: { 'settings.media': expect.any(String) } } })
  await expect(add('Text', { image: await send('sea.png', png) })).rejects.toMatchObject(wrong({ 'settings.image_alt': 'Describe the image for people who cannot see it.' }))
  const activity = await add(null, { media: await send('one.mp3', 'ID3 one') })
  await expect(change(activity, null, { remove_media: true })).rejects.toMatchObject(empty)
  // Nothing of a refused form stays.
  expect(await files.of(s.t.ctx, 'activity', activity.id)).toHaveLength(1)
})

test('it cannot be completed by opening it', async () => {
  await expect(add('Text', {}, { completion_rule: 'viewed' })).rejects.toMatchObject({ cause: { fields: { completion_rule: expect.any(String) } } })
  await add('Text', {}, { completion_rule: 'manual' })
})

test('only those who may read it get it', async () => {
  const activity = await add('Text')
  const later = { opens_at: new Date(Date.now() + 60_000) }
  await s.t.db.updateTable('activities').set(later).where('id', '=', activity.id).execute()
  expect(await shown()).toEqual([])
  expect(await shown(s.teacher)).toHaveLength(1)
  await s.t.db.updateTable('activities').set({ opens_at: null, is_visible: false }).where('id', '=', activity.id).execute()
  expect(await shown()).toEqual([])
  expect(await shown(s.assistant)).toHaveLength(1)

  const members = { student: 'ok', otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  await s.expectRights((api) => api.resources.onCoursePage({ courseId: s.course.id }), { guest: 'login', stranger: 404, ...members })
  await expect(s.t.as(s.student).content.activity({ activityId: activity.id })).rejects.toMatchObject(status('NOT_FOUND'))
})

test('a copy points at a picture of its own', async () => {
  const activity = await add('Look:', { image: await send('sea.png', png), image_alt: 'Waves', media: await send('one.mp3', 'ID3 one') })
  const copy = await duplicateActivity(await s.t.ctxOf(s.teacher), activity)
  const [picture] = await files.of(s.t.ctx, 'activity', copy.id, 'content')
  expect(copy.intro).toBe(`Look:\n\n![Waves](/files/${picture?.id})`)
  expect(copy.intro).not.toBe(activity.intro)
  expect(await files.of(s.t.ctx, 'activity', copy.id, 'media')).toHaveLength(1)
})
