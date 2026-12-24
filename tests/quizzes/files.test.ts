import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { deleteAttempts } from '../../server/modules/quizzes/reports.ts'
import { quizType } from '../../server/modules/quizzes/type.ts'
import type { Row } from '../kit/index.ts'
import { makeScene } from './scene.ts'

let s: Awaited<ReturnType<typeof makeScene>>
beforeEach(async () => {
  s = await makeScene()
})
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** A started attempt with one essay of this kind. */
async function essay(content: object, settings: Parameters<typeof s.quiz>[0] = {}, person: Row<'users'> = s.student) {
  const quiz = await s.quiz(settings, {}, [])
  await s.t.make.questionIn(quiz, 'essay', { content: { format: 'editor', lines: 10, required: false, ...content } })
  const id = await s.start(quiz, person)
  const now = () => s.answer(id, 'essay')
  const { id: answerId } = await now()
  const api = s.t.as(person).quizzes
  return {
    ...{ quiz, id, answerId, now },
    names: async () => (await now()).response?.files?.map((file) => file.name) ?? [],
    async add(...files: [name: string, content: string | Buffer][]) {
      const uploads: string[] = []
      for (const [name, content] of files) uploads.push(await s.t.http(person).upload(name, content))
      await api.addFiles({ id, answerId, uploads })
    },
    remove: (fileId: number) => api.removeFile({ id, answerId, fileId }),
  }
}
const stored = () => s.t.db.selectFrom('files').selectAll().orderBy('id').execute()
const uploadsError = { cause: { fields: { uploads: expect.any(String) } } }

test('files and text of one answer are kept side by side', async () => {
  const mine = await essay({ attachments: 2, attachments_required: 1 })
  await mine.add(['plan.txt', 'Plain words'])
  await s.save(mine.id, 'essay', { text: 'My words' })
  await mine.add(['photo.png', png])
  const { response } = await mine.now()
  expect(response).toMatchObject({ text: 'My words', files: [{ name: 'plan.txt' }, { name: 'photo.png' }] })

  // Emptying the box leaves the files, and removing a file leaves the rest.
  await s.save(mine.id, 'essay', { text: '' })
  expect(await mine.names()).toEqual(['plan.txt', 'photo.png'])
  const [plan, photo] = await stored()
  await mine.remove(plan?.id as number)
  expect(await mine.names()).toEqual(['photo.png'])
  expect(existsSync(join(config.storage, plan?.path as string))).toBe(false)
  await mine.remove(photo?.id as number)
  expect((await mine.now()).response).toBeNull()
})

test('only what the question allows is taken', async () => {
  const mine = await essay({ attachments: 1, file_types: ['pdf', 'txt'], max_file_mb: 1 })
  await expect(mine.add(['photo.png', png])).rejects.toMatchObject(uploadsError)
  await expect(mine.add(['big.txt', 'x'.repeat(1.1 * 1024 * 1024)])).rejects.toMatchObject(uploadsError)
  await expect(mine.add(['one.txt', 'a'], ['two.txt', 'b'])).rejects.toMatchObject(uploadsError)
  await mine.add(['one.txt', 'a'])
  await expect(mine.add(['two.txt', 'b'])).rejects.toMatchObject(uploadsError)
  expect((await stored()).map((file) => file.name)).toEqual(['one.txt'])
  await expect((await essay({})).add(['one.txt', 'a'])).rejects.toMatchObject(uploadsError)
})

test('an answer of files only takes no text and waits for a person', async () => {
  const mine = await essay({ format: 'none', attachments: 1 })
  await s.save(mine.id, 'essay', { text: 'smuggled text' })
  expect((await mine.now()).response).toBeNull()
  await mine.add(['essay.txt', 'Words'])
  await s.submit(mine.id)
  expect([await mine.now(), (await s.attempt(mine.id)).status]).toMatchObject([{ points: null, state: 'needs_marking' }, 'submitted'])
})

test('only the student and their markers open a file, and nothing changes after the end', async () => {
  const mine = await essay({ attachments: 2 })
  await mine.add(['essay.txt', 'Words'])
  const [file] = await stored()
  const status = async (person: Row<'users'>, id = file?.id) => (await s.t.http(person).get(`/quiz-files/${id}`)).statusCode
  const classmate = await s.t.make.student(s.course)
  expect([await status(s.student), await status(s.teacher), await status(classmate), await status(await s.t.make.user())]).toEqual([200, 200, 404, 404])
  const { headers } = await s.t.http(s.teacher).get(`/quiz-files/${file?.id}`)
  expect(headers['content-disposition']).toContain('attachment')
  // This address has essay files only, whatever the person may see elsewhere.
  const other = await s.t.make.file({ attachable_type: 'activity', attachable_id: mine.quiz.id })
  expect(await status(s.teacher, other.id)).toBe(404)
  await expect(mine.remove(other.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })

  await s.submit(mine.id)
  await expect(mine.add(['late.txt', 'Words'])).rejects.toMatchObject({ code: 'FORBIDDEN' })
  await expect(mine.remove(file?.id as number)).rejects.toMatchObject({ code: 'FORBIDDEN' })
  expect(await mine.names()).toEqual(['essay.txt'])
})

test('each attempt has files of its own, and they go with it', async () => {
  const old = await essay({ format: 'editor_files', attachments: 2 }, { builds_on_last: true, max_attempts: null })
  await old.add(['essay.txt', 'Words'])
  const [file] = await stored()
  await s.save(old.id, 'essay', { text: `See [essay.txt](/quiz-files/${file?.id}).` })
  await s.submit(old.id)

  const next = await s.start(old.quiz)
  const copy = (await stored())[1]
  expect((await s.answer(next, 'essay')).response).toEqual({ text: `See [essay.txt](/quiz-files/${copy?.id}).`, files: [{ id: copy?.id, name: 'essay.txt', size: copy?.size }] })

  await deleteAttempts(await s.teacherCtx(), old.quiz, [old.id])
  expect((await stored()).map((one) => one.id)).toEqual([copy?.id])
  expect(existsSync(join(config.storage, file?.path as string))).toBe(false)
  expect((await s.t.http(s.student).get(`/quiz-files/${copy?.id}`)).statusCode).toBe(200)
  await quizType.reset(s.t.ctx, old.quiz)
  expect(await stored()).toEqual([])
})

test('a new attempt never copies a file of someone else', async () => {
  const theirs = await essay({ attachments: 1 }, {}, await s.t.make.student(s.course))
  await theirs.add(['secret.txt', 'Words'])
  const mine = await essay({ attachments: 1 }, { builds_on_last: true, max_attempts: null })
  // An answer that came from a backup can hold ids of another site.
  await s.t.db
    .updateTable('quiz_answers')
    .set({ response: JSON.stringify((await theirs.now()).response) })
    .where('id', '=', mine.answerId)
    .execute()
  await s.submit(mine.id)
  expect((await s.answer(await s.start(mine.quiz), 'essay')).response?.files ?? []).toEqual([])
  expect(await stored()).toHaveLength(1)
})
