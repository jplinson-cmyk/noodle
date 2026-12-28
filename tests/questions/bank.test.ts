import { beforeEach, expect, test } from 'vitest'
import { importInput } from '../../shared/questions-pages.ts'
import { type Bank, expectMissing, only, openBank, queriesOf, wrong } from './bank-scene.ts'
import { forms } from './scene.ts'

let bank: Bank
let courseId: number
beforeEach(async () => {
  bank = await openBank()
  courseId = bank.course.id
})
const api = () => bank.t.as(bank.teacher).questions
const names = async (chosen: Parameters<typeof only>[0] = {}, categoryId: number | null = null) =>
  (await api().bank({ courseId, categoryId, filter: only(chosen) })).list.rows.map((row) => row.name)
const blank = { info: '', id_number: '' }

test('only staff who may change the course work in its bank', async () => {
  const id = await bank.example('single choice')
  const people = await bank.t.everybody(bank.course)
  const staffOnly = { guest: 'login', stranger: 404, student: 403, otherStudent: 403, assistant: 403, teacher: 'ok', manager: 'ok', administrator: 'ok' } as const
  const file = { format: 'gift', category_id: bank.category, file_categories: false, match_grades: 'error', stop_on_error: true } as const
  const held = (await api().preview({ courseId, questionId: id, version: null, behaviour: 'adaptive' })).held
  const input = await api().editor({ courseId, questionId: id, type: null, categoryId: null, quizId: null })
  const response = { selected: ['aa'] }

  const calls: Parameters<typeof people.expectRights>[0][] = [
    ({ questions }) => questions.bank({ courseId, categoryId: null, filter: only() }),
    ({ questions }) => questions.history({ courseId, questionId: id }),
    ({ questions }) => questions.setStatus({ courseId, questionId: id, status: 'ready' }),
    ({ questions }) => questions.duplicate({ courseId, questionId: id }),
    ({ questions }) => questions.saveTags({ courseId, questionId: id, tags: 'a' }),
    ({ questions }) => questions.move({ courseId, ids: [id], target: bank.category }),
    ({ questions }) => questions.categories({ courseId }),
    ({ questions }) => questions.saveCategory({ courseId, categoryId: bank.category, parent_id: null, name: 'A', ...blank }),
    ({ questions }) => questions.moveCategory({ courseId, categoryId: bank.category, by: 1 }),
    async ({ questions }) => {
      const { id } = await bank.t.make.questionCategory({ course_id: courseId })
      return questions.deleteCategory({ courseId, categoryId: id, target: bank.category })
    },
    async ({ questions }, person) => questions.import({ courseId, ...file, file: person ? await bank.t.http(person).upload('some.gift', 'Water is wet {T}') : 'nothing' }),
    ({ questions }) => questions.export({ courseId, format: 'xml', category_id: bank.category, subcategories: true, write_categories: true }),
    ({ questions }) => questions.editor({ courseId, questionId: id, type: null, categoryId: null, quizId: null }),
    ({ questions }) => questions.save({ courseId, questionId: id, quizId: null, page: null, ...input.values }),
    ({ questions }) => questions.preview({ courseId, questionId: id, version: null, behaviour: 'deferred' }),
    ({ questions }) => questions.previewFill({ courseId, held }),
    ({ questions }) => questions.previewCheck({ courseId, held, response }),
    ({ questions }) => questions.previewFinish({ courseId, held, response }),
    async ({ questions }) => questions.delete({ courseId, ids: [await bank.question('description')] }),
  ]
  // A try with a wrong answer and a hint, so that "Try again" is there.
  const hinted = await bank.question('single_choice', { ...forms['single choice'][1], hints: [{ text: 'No', clear: false, count: false }] })
  const started = await api().preview({ courseId, questionId: hinted, version: null, behaviour: 'interactive' })
  const wrongly = await api().previewCheck({ courseId, held: started.held, response: { selected: ['cc'] } })
  calls.push(({ questions }) => questions.previewAgain({ courseId, held: wrongly.held, response: null }))

  for (const call of calls) await people.expectRights(call, staffOnly)
})

test('the list filters and sorts', async () => {
  const child = await bank.t.make.questionCategory({ course_id: courseId, parent_id: bank.category })
  await bank.question('description', { name: 'Alpha', text: 'About planets' })
  await bank.question('description', { name: 'Beta' }, { status: 'draft' })
  await bank.question('essay', { name: 'Seasons' }, { category_id: child.id, tags: ['hard'] })
  const foreign = await bank.t.make.question()

  expect(await names()).toEqual(['Alpha', 'Beta', 'Seasons'])
  expect(await names({ desc: true })).toEqual(['Seasons', 'Beta', 'Alpha'])
  expect(await names({ sub: false })).toEqual(['Alpha', 'Beta'])
  expect(await names({ search: 'PLANETS' })).toEqual(['Alpha'])
  expect(await names({ search: '%' })).toEqual([])
  expect(await names({ state: 'draft' })).toEqual(['Beta'])
  expect(await names({ tag: 'hard' })).toEqual(['Seasons'])
  expect(await names({ type: 'essay' })).toEqual(['Seasons'])
  expect(await names({ creator: bank.teacher.id })).toHaveLength(3)
  expect(await names({ creator: 424242 })).toEqual([])
  expect(await names({}, child.id)).toEqual(['Seasons'])
  // Words from an address that mean nothing fall back to the usual.
  expect(await names({ sort: 'answer_key' as 'name', type: 'magic' as 'essay' })).toHaveLength(3)

  // The category of another course is as good as none.
  const page = await api().bank({ courseId, categoryId: foreign.category_id, filter: only() })
  expect(page.category.id).toBe(bank.category)
  expect(page.categories.map((one) => [one.id, one.depth, one.count])).toEqual([
    [bank.category, 0, 2],
    [child.id, 1, 1],
  ])
})

test('one entry in the menu stands for both kinds of multiple choice', async () => {
  await bank.example('single choice')
  await bank.example('multiple choice')
  expect(await names({ type: 'single_choice' })).toHaveLength(2)
})

test('the answer key stays on the server', async () => {
  await bank.example('single choice')
  const sent = JSON.stringify([
    await api().bank({ courseId, categoryId: null, filter: only() }),
    await api().history({ courseId, questionId: (await bank.versions())[0]?.question_id as number }),
  ])
  expect(sent).not.toMatch(/answer_key|correct|fraction/)
})

test('tags in use in this course are offered', async () => {
  await bank.question('description', {}, { tags: ['easy'] })
  await bank.t.make.questionTag({ question_id: (await bank.t.make.question()).id, tag: 'elsewhere' })
  expect((await api().bank({ courseId, categoryId: null, filter: only() })).tags).toEqual(['easy'])
  expect((await api().editor({ courseId, questionId: null, type: 'essay', categoryId: null, quizId: null })).allTags).toEqual(['easy'])
})

test('the number of queries does not grow with the list', async () => {
  const quiz = await bank.t.make.quiz({ course_id: courseId })
  const pages = [
    () => api().bank({ courseId, categoryId: null, filter: only() }),
    () => api().contents.show({ activityId: quiz.id }),
    () => api().contents.offered({ activityId: quiz.id, categoryId: null, subcategories: true, search: '' }),
  ]
  for (const page of pages) {
    await bank.t.make.questionIn(quiz, 'single_choice', { created_by: bank.teacher.id })
    // The first visit also stores when this person was last here.
    await page()
    const few = await queriesOf(bank.t, page)
    for (let count = 0; count < 8; count++) await bank.t.make.questionIn(quiz, 'essay', { created_by: (await bank.t.make.user()).id })
    expect(await queriesOf(bank.t, page)).toBe(few)
  }
})

test('status, a copy, tags and history', async () => {
  const id = await bank.example('single choice', { name: 'Closest planet' }, { tags: ['old'] })
  await api().setStatus({ courseId, questionId: id, status: 'draft' })
  await api().duplicate({ courseId, questionId: id })
  await api().saveTags({ courseId, questionId: id, tags: 'Space,  easy , ' })

  const [first, copy] = await bank.versions()
  expect([first?.status, copy?.status, copy?.name]).toEqual(['draft', 'draft', 'Closest planet (copy)'])
  expect(copy?.answer_key).toEqual(first?.answer_key)
  expect((await bank.tagsOf(id)).sort()).toEqual(['easy', 'space'])
  expect(await bank.tagsOf(copy?.question_id as number)).toEqual(['old'])
  expect(await api().history({ courseId, questionId: id })).toMatchObject([{ number: 1, name: 'Closest planet', creator: bank.teacher.name }])
  await expect(api().setStatus({ courseId, questionId: id, status: 'gone' as 'draft' })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
})

test('deleted questions stay in the quizzes that use them', async () => {
  const quiz = await bank.t.make.quiz({ course_id: courseId })
  const used = await bank.t.make.questionIn(quiz)
  const other = await bank.question('description', { name: 'Alone' })
  const shown = await api().bank({ courseId, categoryId: null, filter: only() })
  expect(shown.list.rows.map((row) => row.quizzes)).toEqual([0, 1])

  expect(await api().delete({ courseId, ids: [used.id, other] })).toEqual({ count: 2 })
  expect(await names()).toEqual([])
  const { sections } = await api().contents.show({ activityId: quiz.id })
  expect(sections[0]?.slots[0]?.question).toMatchObject({ name: 'Closest planet', deleted: true })
})

test('questions of another course cannot be touched', async () => {
  const foreign = await bank.t.make.question()
  const mine = await bank.question('description')
  const { questions } = bank.t.as(bank.teacher)
  const at = { courseId, questionId: foreign.id }
  await expectMissing(
    () => questions.delete({ courseId, ids: [foreign.id] }),
    () => questions.duplicate(at),
    () => questions.setStatus({ ...at, status: 'draft' }),
    () => questions.saveTags({ ...at, tags: 'a' }),
    () => questions.history(at),
    () => questions.preview({ ...at, version: null, behaviour: 'deferred' }),
    () => questions.editor({ ...at, type: null, categoryId: null, quizId: null }),
    () => questions.move({ courseId, ids: [mine], target: foreign.category_id }),
  )
  // Among questions of this course it is left where it is.
  expect(await questions.move({ courseId, ids: [foreign.id, mine], target: bank.category })).toMatchObject({ message: expect.stringContaining('1 question moved to') })
  expect(await bank.t.db.selectFrom('questions').select(['category_id', 'status', 'deleted_at']).where('id', '=', foreign.id).executeTakeFirst()).toEqual({
    category_id: foreign.category_id,
    status: 'ready',
    deleted_at: null,
  })
})

test('categories are added, changed, moved and deleted', async () => {
  const save = (categoryId: number | null, name: string, parent_id: number | null) => api().saveCategory({ courseId, categoryId, name, parent_id, ...blank })
  const tree = () => api().categories({ courseId })
  const idOf = async (name: string) => (await tree()).find((one) => one.name === name)?.id as number

  await save(null, 'Biology', bank.category)
  const biology = await idOf('Biology')
  await save(null, 'Cells', biology)
  const cells = await idOf('Cells')
  await expect(save(null, ' ', null)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
  const question = await bank.question('description', {}, { category_id: biology })
  const slot = await bank.t.make.quizSlot({ activity_id: (await bank.t.make.quiz({ course_id: courseId })).id, question_id: null, random_category_id: biology })

  await expect(save(biology, 'Biology', cells)).rejects.toMatchObject(wrong({ parent_id: 'A category cannot go inside itself.' }))
  await expect(save(biology, 'Biology', biology)).rejects.toMatchObject(wrong({ parent_id: 'A category cannot go inside itself.' }))
  await save(biology, 'Life', null)
  expect((await tree()).map((one) => [one.name, one.depth])).toEqual([
    [expect.stringContaining('Default for'), 0],
    ['Life', 0],
    ['Cells', 1],
  ])
  await api().moveCategory({ courseId, categoryId: biology, by: -1 })
  expect((await tree())[0]?.id).toBe(biology)

  await expect(api().deleteCategory({ courseId, categoryId: biology, target: biology })).rejects.toMatchObject(wrong({ target: 'Choose another category.' }))
  await api().deleteCategory({ courseId, categoryId: biology, target: cells })
  expect((await tree()).map((one) => [one.id, one.parent_id])).toEqual(expect.arrayContaining([[cells, null]]))
  expect(await idOf('Life')).toBeUndefined()
  expect((await bank.versions()).find((one) => one.question_id === question)?.category_id).toBe(cells)
  expect((await bank.t.db.selectFrom('quiz_slots').select('random_category_id').where('id', '=', slot.id).executeTakeFirst())?.random_category_id).toBe(cells)
})

test('two teachers who delete two categories into each other do not collide', async () => {
  for (let round = 0; round < 8; round++) {
    const [a, b] = [await bank.t.make.questionCategory({ course_id: courseId }), await bank.t.make.questionCategory({ course_id: courseId })]
    await bank.question('description', {}, { category_id: a.id })
    await bank.question('description', {}, { category_id: b.id })
    const results = await Promise.allSettled([
      api().deleteCategory({ courseId, categoryId: a.id, target: b.id }),
      api().deleteCategory({ courseId, categoryId: b.id, target: a.id }),
    ])
    expect(results.map((one) => (one.status === 'fulfilled' ? 'ok' : one.reason.code)).sort()).toEqual(['NOT_FOUND', 'ok'])
  }
})

test('a category keeps its place when it is changed', async () => {
  const under = { course_id: courseId, parent_id: bank.category }
  const first = await bank.t.make.questionCategory({ ...under, name: 'First', position: 1 })
  await bank.t.make.questionCategory({ ...under, name: 'Second', position: 2 })
  await api().saveCategory({ courseId, categoryId: first.id, parent_id: bank.category, name: 'First, renamed', ...blank })
  expect((await api().categories({ courseId })).map((one) => one.name).slice(1)).toEqual(['First, renamed', 'Second'])
})

test('categories of another course cannot be touched', async () => {
  const foreign = await bank.t.make.questionCategory()
  const at = { courseId, categoryId: foreign.id }
  await expectMissing(
    () => api().saveCategory({ ...at, parent_id: null, name: 'X', ...blank }),
    () => api().moveCategory({ ...at, by: 1 }),
    () => api().deleteCategory({ ...at, target: bank.category }),
    () => api().deleteCategory({ courseId, categoryId: bank.category, target: foreign.id }),
  )
  await expect(api().saveCategory({ courseId, categoryId: null, parent_id: foreign.id, name: 'X', ...blank })).rejects.toMatchObject(wrong({ parent_id: 'Choose a category.' }))
})

test('the upload limit of a course is for its students, not for question files', async () => {
  await bank.t.db.updateTable('courses').set({ max_upload_mb: 1 }).where('id', '=', courseId).execute()
  const big = `// ${'x'.repeat(1_100_000)}\n\nWater is wet {T}`
  const file = await bank.t.http(bank.teacher).upload('big.gift', big)
  const done = await api().import({ courseId, format: 'gift', category_id: bank.category, file_categories: false, match_grades: 'error', stop_on_error: true, file })
  expect(done.names).toHaveLength(1)
})

test('a file goes in and comes out', async () => {
  const upload = (name: string, content: string | Buffer) => bank.t.http(bank.teacher).upload(name, content)
  const bring = async (file: string | null) =>
    api().import({ courseId, format: 'gift', category_id: bank.category, file_categories: false, match_grades: 'error', stop_on_error: true, file })
  // Saved by an older program, so not in UTF-8.
  expect(await bring(await upload('some.gift', Buffer.from('::Caf\xe9:: Water is wet {T}\n\n::Two:: Two plus two {=4 ~5}', 'latin1')))).toEqual({
    names: ['Café', 'Two'],
    problems: [],
  })
  expect(await bring(await upload('some.txt', 'Nothing here {'))).toMatchObject({ names: [], problems: [expect.any(String)] })

  await expect(bring(await upload('picture.pdf', '%PDF-1.4'))).rejects.toMatchObject(wrong({ file: expect.stringContaining('not the right type') }))
  await expect(bring('somebody else')).rejects.toMatchObject(wrong({ file: 'The file is no longer here. Choose it again.' }))
  expect(importInput.shape.file.safeParse(null).error?.issues[0]?.message).toBe('Choose a file.')

  const out = await api().export({ courseId, format: 'xml', category_id: bank.category, subcategories: true, write_categories: false })
  expect(out).toMatchObject({ count: 2, left_out: 0, name: expect.stringMatching(/^questions-default-for-.*-\d{8}-\d{4}\.xml$/) })
  expect(out.text).toContain('Café')
  await expectMissing(
    async () => api().export({ courseId, format: 'xml', category_id: (await bank.t.make.questionCategory()).id, subcategories: true, write_categories: true }),
    async () =>
      api().import({
        courseId,
        format: 'gift',
        category_id: (await bank.t.make.questionCategory()).id,
        file_categories: false,
        match_grades: 'error',
        stop_on_error: true,
        file: await upload('some.gift', 'Yes {T}'),
      }),
  )
})
