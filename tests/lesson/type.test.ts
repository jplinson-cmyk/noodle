import { existsSync } from 'node:fs'
import { beforeEach, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { activityForm } from '../../server/core/activities.ts'
import { files } from '../../server/core/files.ts'
import { duplicateActivity } from '../../server/core/outline.ts'
import { decrypt } from '../../server/core/secret.ts'
import { ownData } from '../../server/modules/lesson/own-data.ts'
import { pagesOf } from '../../server/modules/lesson/pages.ts'
import { lessonType } from '../../server/modules/lesson/type.ts'
import type { LessonSettings } from '../../shared/lesson.ts'
import { makeScene, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})
const load = async (activity: { id: number }) => (await activityForm(s.as(s.teacher), await reload(activity))).settings as LessonSettings
const reload = ({ id }: { id: number }) => s.db.selectFrom('activities').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
const passwordOf = async ({ id }: { id: number }) => {
  const { password } = await s.db.selectFrom('lessons').select('password').where('activity_id', '=', id).executeTakeFirstOrThrow()
  return password === null ? null : decrypt(password)
}

test('settings go in and come out, and the password stays on the server', async () => {
  const activity = await s.lesson({ requires_password: true, password: 'sesame', max_tries: 3, max_points: 50, pass_points: 25, time_limit_minutes: 30 })
  expect(await load(activity)).toMatchObject({ requires_password: true, password: '', max_tries: 3, max_points: 50, pass_points: 25, time_limit_minutes: 30 })

  // Blank keeps the password; switching it off removes it.
  await s.edit(activity, { max_tries: 2 })
  expect(await passwordOf(activity)).toBe('sesame')
  await s.edit(activity, { requires_password: false })
  expect(await passwordOf(activity)).toBeNull()
  await expect(s.edit(activity, { requires_password: true })).rejects.toMatchObject(wrong({ 'settings.password': 'Type a password, or switch it off.' }))
  await expect(s.edit(activity, { pass_points: 51 })).rejects.toMatchObject(wrong({ 'settings.pass_points': 'The grade to pass cannot be more than the maximum.' }))
  await expect(s.edit(activity, { max_tries: 11 })).rejects.toMatchObject(wrong({ 'settings.max_tries': 'Use a whole number from 0 to 10.' }))
})

test('a copy has its own pages, and its jumps lead to them', async () => {
  const activity = await s.lesson({ requires_password: true, password: 'sesame', max_points: 30 })
  const end = await s.page(activity, 'content', 'The end')
  await s.page(activity, 'content', 'Start', [{ id: 'a', text: 'Go', jump: String(end) }])
  await s.play(activity, s.student, 'sesame')

  const copy = await duplicateActivity(s.as(s.teacher), activity)
  const [first, second] = await pagesOf(s.t.ctx, copy.id)
  expect([first?.title, second?.title, second?.answers[0]?.jump]).toEqual(['The end', 'Start', String(first?.id)])
  expect(first?.id).not.toBe(end)
  expect((await pagesOf(s.t.ctx, activity.id))[1]?.answers[0]?.jump).toBe(String(end))
  expect([await passwordOf(copy), (await load(copy)).max_points, await s.attempts(copy)]).toEqual(['sesame', 30, []])
})

test('the next activity is one of the same course', async () => {
  const next = await s.make.page({ course_id: s.course.id, title: 'Tides' })
  const foreign = await s.make.page()
  const activity = await s.lesson({ next_activity_id: next.id })
  const form = await s.t.as(s.teacher).lesson.settingsForm({ courseId: s.course.id, activityId: activity.id })
  expect(form).toMatchObject({ activities: expect.arrayContaining([{ value: next.id, label: 'Tides' }]), media: null })
  expect(form.activities.map((one) => one.value)).not.toContain(activity.id)

  for (const id of [foreign.id, activity.id]) {
    await expect(s.edit(activity, { next_activity_id: id })).rejects.toMatchObject(wrong({ 'settings.next_activity_id': 'Choose one of the activities in the list.' }))
  }

  // A copy in another course leads nowhere.
  expect((await load(await duplicateActivity(s.as(s.teacher), activity))).next_activity_id).toBe(next.id)
  const there = await duplicateActivity(s.as(s.teacher), activity, await s.make.section())
  expect((await load(there)).next_activity_id).toBeNull()

  await s.change(next, { deleted_at: new Date() })
  expect((await load(activity)).next_activity_id).toBeNull()
})

test('a file stays at hand on every page', async () => {
  const activity = await s.lesson()
  await s.choice(activity, 'one')
  await s.choice(activity, 'two')
  const upload = (name: string, content: string | Buffer) => s.t.http(s.teacher).upload(name, content)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  await expect(upload('virus.exe', 'MZ').then((media) => s.edit(activity, { media }))).rejects.toThrow()
  await s.edit(activity, { media: await upload('map.png', png) })
  const stored = async (of: { id: number }) => files.of(s.t.ctx, 'activity', of.id, 'content')
  const [file] = await stored(activity)
  if (!file) throw new Error('The file is not there.')

  const p = await s.play(activity)
  expect(p.view.media).toMatchObject({ id: file.id, name: 'map.png' })
  await p.answer('r')
  expect(p.view).toMatchObject({ page: { title: 'two' }, media: { name: 'map.png' } })
  expect((await s.t.http(s.student).get(`/files/${file.id}`)).statusCode).toBe(200)
  expect(await s.t.as(s.teacher).lesson.settingsForm({ courseId: s.course.id, activityId: activity.id })).toMatchObject({ media: 'map.png' })

  const copy = await duplicateActivity(s.as(s.teacher), activity)
  expect(await stored(copy)).toMatchObject([{ name: 'map.png' }])
  await s.edit(activity, { media: await upload('notes.txt', 'Notes') })
  expect((await stored(activity)).map((one) => one.name)).toEqual(['notes.txt'])
  await s.edit(activity, { removes_media: true })
  expect([(await stored(activity)).length, (await stored(copy)).length]).toEqual([0, 1])
  expect(existsSync(`${config.storage}/${file.path}`)).toBe(false)
})

test('a practice lesson has no column in the gradebook, and gets it back when it counts again', async () => {
  const activity = await s.lesson({ allows_retakes: true, retake_grading: 'highest', max_points: 40, pass_points: 10 })
  await s.choice(activity, 'one', {}, { jump: 'next' })
  await (await s.play(activity)).answer('w')
  expect(await s.grade(activity)).toBe(0)

  await s.edit(activity, {}, { completion_rule: 'passed' })
  await expect(s.edit(activity, { is_practice: true })).rejects.toMatchObject(wrong({ completion_rule: 'A practice lesson has no grade. Choose another completion rule.' }))
  await s.edit(activity, { is_practice: true }, { completion_rule: 'submitted' })
  const columns = () => s.db.selectFrom('grade_items').select('id').where('activity_id', '=', activity.id).where('deleted_at', 'is', null).execute()
  expect(await columns()).toEqual([])
  const p = await s.play(activity)
  await p.answer('r')
  // Students still see what they reached.
  expect(p.view.score).toMatchObject({ percent: 100 })
  expect(await s.grade(activity)).toBe(0)

  expect(await load(activity)).toMatchObject({ max_points: 40, pass_points: 10, is_practice: true })
  await s.edit(activity, { is_practice: false })
  expect([(await columns()).length, await s.grade(activity)]).toEqual([1, 40])
})

test('a new practice lesson never has a grade', async () => {
  const activity = await s.lesson({ is_practice: true })
  await s.choice(activity, 'one')
  await (await s.play(activity)).answer('r')
  expect(await s.db.selectFrom('grade_items').selectAll().where('activity_id', '=', activity.id).execute()).toEqual([])
})

test('a reset clears attempts and keeps pages', async () => {
  const activity = await s.lesson()
  await s.choice(activity, 'one')
  await (await s.play(activity)).answer('r')
  await s.play(activity, s.teacher)
  expect(await lessonType.submitters(s.t.ctx, activity)).toEqual([s.student.id])
  await lessonType.reset(s.t.ctx, activity)
  expect([await s.attempts(activity), await s.answers(activity), (await pagesOf(s.t.ctx, activity.id)).length]).toEqual([[], [], 1])
})

test('a copy of your own data has what you answered, and marks only when they are out', async () => {
  const activity = await s.lesson({ custom_scoring: true })
  await s.page(activity, 'essay', 'Why?')
  await (await s.play(activity)).answer('Because')
  const [essay] = await s.answers(activity)
  await s.t.as(s.teacher).lesson.markEssay({ activityId: activity.id, answerId: essay?.id as number, points: 1, feedback: 'Fine' })
  const mine = () => ownData(s.t.ctx, s.student.id)
  expect(await mine()).toMatchObject({ lesson_attempts: [{ lesson: 'Reefs', number: 1, percent: 100, answers: [{ question: 'Why?', answer: ['Because'], feedback: 'Fine' }] }] })
  await s.db.updateTable('grade_items').set({ is_visible: false }).where('activity_id', '=', activity.id).execute()
  expect(await mine()).toMatchObject({ lesson_attempts: [{ percent: null, answers: [{ answer: ['Because'], feedback: null }] }] })
  expect(await ownData(s.t.ctx, s.teacher.id)).toEqual({ lesson_attempts: [] })
})
