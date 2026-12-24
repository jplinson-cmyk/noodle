import { beforeEach, expect, test } from 'vitest'
import { files } from '../../server/core/files.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { makeScene, png, type Scene, status, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const page = (given: Record<string, unknown> = {}) => ({ body: '', image: null, image_alt: '', show_title: true, show_description: true, show_modified: true, ...given })
const read = ({ id }: { id: number }, person = s.student) => s.t.as(person).resources.page({ activityId: id })
const pictures = ({ id }: { id: number }) => files.of(s.t.ctx, 'activity', id, 'content')

test('a teacher makes a page, a student reads it, and the teacher changes it', async () => {
  const activity = await s.add('page', page({ body: 'The Moon **pulls** the sea.' }))
  expect(await read(activity)).toEqual({ body: 'The Moon **pulls** the sea.', modifiedAt: expect.any(Date) })

  const teacher = s.t.as(s.teacher)
  const { values } = await teacher.content.editForm({ activityId: activity.id })
  expect(values).toMatchObject({ title: 'Tides', settings: page({ body: 'The Moon **pulls** the sea.' }) })
  await teacher.content.change({
    activityId: activity.id,
    ...values,
    settings: page({ body: 'High and low water.', show_title: false, show_description: false, show_modified: false }),
  })
  expect(await read(activity)).toEqual({ body: 'High and low water.', modifiedAt: null })
  expect(await s.t.as(s.student).content.activity({ activityId: activity.id })).toMatchObject({ hideTitle: true, intro: null })
})

test('a page has text or a picture, and a picture has a description', async () => {
  const image = await s.t.http(s.teacher).upload('moon.png', png)
  await expect(s.add('page', page({ body: '  ' }))).rejects.toMatchObject(wrong({ 'settings.body': 'Write some content or add an image.' }))
  await expect(s.add('page', page({ image }))).rejects.toMatchObject(wrong({ 'settings.image_alt': 'Describe the image for people who cannot see it.' }))
  const text = await s.t.http(s.teacher).upload('moon.png', 'not a picture')
  await expect(s.add('page', page({ image: text, image_alt: 'Moon' }))).rejects.toMatchObject({ cause: { fields: { 'settings.image': expect.any(String) } } })
  // Nothing of a refused form stays.
  expect(await s.t.db.selectFrom('activities').select('id').execute()).toEqual([])
})

test('a picture goes to the end of the text, and away with it', async () => {
  const image = await s.t.http(s.teacher).upload('moon.png', png)
  const activity = await s.add('page', page({ body: 'Look:', image, image_alt: 'The [full] Moon' }))
  const [picture] = await pictures(activity)
  if (!picture) throw new Error('The picture is not there.')
  const { body } = await read(activity)
  expect(body).toBe(`Look:\n\n![The \\[full\\] Moon](/files/${picture.id})`)
  expect((await s.t.http(s.student).get(`/files/${picture.id}`)).statusCode).toBe(200)
  expect((await s.t.http(s.stranger).get(`/files/${picture.id}`)).statusCode).toBe(404)

  // A copy has a picture of its own.
  const copy = await duplicateActivity(await s.t.ctxOf(s.teacher), activity)
  const [own] = await pictures(copy)
  expect(own?.id).not.toBe(picture.id)
  expect((await read(copy, s.teacher)).body).toBe(body.replace(`/files/${picture.id}`, `/files/${own?.id}`))

  await s.t.as(s.teacher).content.change({ activityId: activity.id, ...s.form(page({ body: 'Look up.' })) })
  expect(await pictures(activity)).toEqual([])
  expect(await pictures(copy)).toHaveLength(1)
})

test('who may read a page', async () => {
  const { id } = await s.add('page', page({ body: 'Text' }))
  const ask = (api: ReturnType<typeof s.t.as>) => api.resources.page({ activityId: id })
  const members = { otherStudent: 'ok', assistant: 'ok', teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  await s.expectRights(ask, { guest: 'login', stranger: 404, student: 'ok', ...members })

  await s.t.db.updateTable('activities').set({ is_visible: false }).where('id', '=', id).execute()
  await s.expectRights(ask, { guest: 'login', stranger: 404, student: 404, ...members, otherStudent: 404 })
  await s.t.db
    .updateTable('activities')
    .set({ is_visible: true, opens_at: new Date(Date.now() + 60_000) })
    .where('id', '=', id)
    .execute()
  await expect(read({ id })).rejects.toMatchObject(status('FORBIDDEN'))
  // Another type of activity has no page here.
  await expect(read(await s.add('link', { url: 'https://example.com', display: 'auto' }), s.teacher)).rejects.toMatchObject(status('NOT_FOUND'))
})
