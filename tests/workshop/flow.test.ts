import { beforeEach, describe, expect, test } from 'vitest'
import type { Activity } from '../../server/core/activities.ts'
import { systemContext } from '../../server/core/context.ts'
import { phasesJob } from '../../server/modules/workshop/phases.ts'
import { inDays, makeScene, notFound, refused, type Scene, wrong } from './scene.ts'

let s: Scene
beforeEach(async () => {
  s = await makeScene()
})

const work = (activity: Activity, more: object = {}) => ({ activityId: activity.id, title: 'On rivers', body: 'Rivers flow', uploads: [], removed: [], ...more })

test('a workshop from setup to grades', async () => {
  const { t, teacher, student, classmate } = s
  const activity = await s.workshop({ submission_instructions: 'Write 500 words', conclusion: 'Thank you all' })
  const at = { activityId: activity.id }
  const [mine, theirs, staff] = [t.as(student).workshop, t.as(classmate).workshop, t.as(teacher).workshop]

  expect(await mine.home(at)).toMatchObject({ phase: 'setup', staff: false, runsAll: false, submission_instructions: null, conclusion: null, own: null })
  expect(await staff.home(at)).toMatchObject({ staff: true, runsAll: true, submission_instructions: 'Write 500 words', own: null })

  await staff.changePhase({ ...at, to: 'submission' })
  expect(await mine.home(at)).toMatchObject({ submission_instructions: 'Write 500 words', own: { work: null, canSubmit: true } })
  const upload = await t.http(student).upload('notes.txt', 'notes')
  await mine.submit(work(activity, { uploads: [upload] }))
  const [rivers] = await s.submissions(activity)
  if (!rivers) throw new Error('Nothing was handed in.')
  const one = { ...at, id: rivers.id }
  const lakes = await s.submit(activity, classmate, 'On lakes')
  expect((await mine.home(at)).own).toMatchObject({ canChange: true, canSubmit: false, work: { title: 'On rivers', files: [{ name: 'notes.txt' }] } })
  const file = (await mine.submission(one)).work.files[0]

  // Nobody reads the work of others before the assessment phase.
  await staff.allocate({ ...at, author: rivers.id, reviewer: classmate.id })
  await staff.allocate({ ...at, author: lakes.id, reviewer: student.id })
  await expect(theirs.assessment(one)).rejects.toMatchObject(notFound)
  expect((await theirs.home(at)).own?.toAssess).toEqual([])
  expect((await t.http(classmate).get(`/files/${file?.id}`)).statusCode).toBe(404)

  await staff.changePhase({ ...at, to: 'assessment' })
  expect((await theirs.home(at)).own?.toAssess).toEqual([{ id: rivers.id, title: 'On rivers', author: 'Ada First', done: false }])
  expect(await theirs.assessment(one)).toMatchObject({
    canAssess: true,
    work: { author: 'Ada First' },
    criteria: [{ description: 'Clear structure' }, { description: 'Good sources' }],
    own: { done: false },
  })
  expect((await t.http(classmate).get(`/files/${file?.id}`)).statusCode).toBe(200)

  const [first, second] = (await s.criteria(activity)).map((criterion) => criterion.id)
  await expect(theirs.assess({ ...one, answers: await s.answers(activity, [11, null]), feedback: '' })).rejects.toMatchObject(
    wrong({ [`answers.${first}.points`]: 'Enter a grade from 0 to 10.', [`answers.${second}.points`]: 'Fill in the grade for criterion 2.' }),
  )
  const answers = { [String(first)]: { points: 8, comment: 'Well ordered' }, [String(second)]: { points: 6, comment: '' } }
  expect(await theirs.assess({ ...one, answers, feedback: 'Nice read' })).toEqual({ next: null })
  expect(await s.assessments(rivers)).toMatchObject([{ percent: 70, feedback: 'Nice read' }])

  // The writer sees nothing until the end.
  expect(await mine.submission(one)).toMatchObject({ assessments: [], points: null, evaluation: null, heldBack: false })

  await staff.changePhase({ ...at, to: 'evaluation' })
  expect(await mine.home(at)).toMatchObject({ marks: null, conclusion: null })
  await staff.calculate({ ...at, strictness: 5 })
  expect((await s.workshopOf(activity)).strictness).toBe(5)
  expect(await staff.report(at)).toMatchObject({
    graded: true,
    max: 80,
    rows: [
      { name: 'Ada First', points: 56, received: [{ points: 56, name: 'Ben Second' }] },
      { name: 'Ben Second', points: null },
    ],
  })

  expect((await staff.submission(one)).assessments).toMatchObject([{ by: 'Ben Second', answers: { [String(first)]: { points: 8, comment: 'Well ordered' } } }])
  await expect(staff.saveGrade({ ...one, points: 81, feedback: '', publish: false })).rejects.toMatchObject(wrong({ points: 'Enter a grade from 0 to 80.' }))
  await staff.saveGrade({ ...one, points: 60, feedback: 'Strong work', publish: true })

  expect(await s.db.selectFrom('grades').selectAll().execute()).toEqual([])
  await staff.changePhase({ ...at, to: 'closed' })

  expect(await mine.home(at)).toMatchObject({
    conclusion: 'Thank you all',
    marks: [
      { label: 'Grade for submission', points: 60, max: 80, feedback: 'Strong work' },
      { label: 'Grade for assessment', points: 0, max: 20 },
    ],
  })
  const read = await mine.submission(one)
  expect(read).toMatchObject({ heldBack: false, assessments: [{ by: null, feedback: 'Nice read', points: 56, quality: null, review: null }] })
  expect(JSON.stringify(read)).not.toContain('Ben Second')
  expect(await theirs.home(at)).toMatchObject({ marks: [{ label: 'Grade for assessment', points: 20 }], published: [{ id: rivers.id, title: 'On rivers', author: 'Ada First' }] })
  expect(await theirs.submission(one)).toMatchObject({ work: { title: 'On rivers' }, assessments: [], points: null })
})

describe('handing in', () => {
  test('one can change or take back work until the deadline', async () => {
    const { t, student, classmate } = s
    const activity = await s.workshop({ files_mode: 'required' }, { due_at: inDays(1), completion_rule: 'submitted' })
    await s.phase(activity, 'submission')
    const mine = t.as(student).workshop
    const file = (name: string) => t.http(student).upload(name, 'text')
    const done = () => s.db.selectFrom('activity_completions').select('user_id').execute()

    await expect(mine.submit(work(activity))).rejects.toMatchObject(wrong({ uploads: 'Add a file.' }))
    await expect(mine.submit(work(activity, { uploads: [await file('a.txt'), await file('b.txt')] }))).rejects.toMatchObject(wrong({ uploads: 'You can hand in 1 file.' }))
    await mine.submit(work(activity, { uploads: [await file('a.txt')] }))
    expect(await done()).toEqual([{ user_id: student.id }])

    const form = await mine.submissionForm({ activityId: activity.id, example: null })
    expect(form).toMatchObject({ title: 'On rivers', files: [{ name: 'a.txt' }], canDelete: true })
    const removed = form.files.map((one) => one.id)
    await expect(mine.submit(work(activity, { uploads: [await file('b.txt')] }))).rejects.toMatchObject(wrong({ uploads: expect.any(String) }))
    await expect(mine.submit(work(activity, { removed }))).rejects.toMatchObject(wrong({ uploads: 'Add a file.' }))
    await mine.submit(work(activity, { removed, uploads: [await file('b.txt')] }))
    expect((await mine.submissionForm({ activityId: activity.id, example: null })).files.map((one) => one.name)).toEqual(['b.txt'])

    const [first] = await s.submissions(activity)
    await mine.deleteSubmission({ activityId: activity.id, id: first?.id ?? 0 })
    expect(await s.submissions(activity)).toEqual([])
    expect(await s.db.selectFrom('files').selectAll().execute()).toEqual([])
    expect(await done()).toEqual([])

    await s.set(activity, { files_mode: 'optional' })
    const { id } = await s.submit(activity, student)
    await s.travel(inDays(2))
    await expect(mine.submit(work(activity))).rejects.toMatchObject(refused())
    await expect(mine.deleteSubmission({ activityId: activity.id, id })).rejects.toMatchObject(refused())
    await expect(t.as(classmate).workshop.submit(work(activity))).rejects.toMatchObject(refused())
  })

  test('text and files follow the settings, and a file of somebody else is never taken away', async () => {
    const { t, student, classmate } = s
    const activity = await s.workshop({ text_mode: 'off', files_mode: 'optional' })
    await s.phase(activity, 'submission')
    const [mine, theirs] = [t.as(student).workshop, t.as(classmate).workshop]
    await mine.submit(work(activity, { uploads: [await t.http(student).upload('a.txt', 'text')] }))
    const [one] = await s.submissions(activity)
    expect(one?.body).toBeNull()
    const file = (await mine.submissionForm({ activityId: activity.id, example: null })).files[0]
    await theirs.submit(work(activity, { uploads: [await t.http(classmate).upload('b.txt', 'text')], removed: [file?.id] }))
    expect(await s.db.selectFrom('files').select('name').orderBy('id').execute()).toEqual([{ name: 'a.txt' }, { name: 'b.txt' }])

    await s.edit(activity, { text_mode: 'optional', files_mode: 'off' })
    const upload = await t.http(classmate).upload('c.txt', 'text')
    await expect(theirs.submit(work(activity, { uploads: [upload] }))).rejects.toMatchObject(wrong({ uploads: 'This workshop does not take files.' }))
    await expect(theirs.submit(work(activity, { title: ' ' }))).rejects.toThrow('Enter a title.')
    await s.edit(activity, { text_mode: 'required' })
    await expect(theirs.submit(work(activity, { body: '  ' }))).rejects.toMatchObject(wrong({ body: 'Write your text.' }))
  })

  test('pressing the button twice hands in one piece of work', async () => {
    const activity = await s.workshop()
    await s.phase(activity, 'submission')
    const mine = s.t.as(s.student).workshop
    const both = await Promise.allSettled([mine.submit(work(activity)), mine.submit(work(activity))])
    expect(both.map((one) => one.status)).toContain('fulfilled')
    expect(await s.submissions(activity)).toHaveLength(1)
  })

  test('late work is only for those who sent nothing', async () => {
    const { t, student, classmate, teacher } = s
    const activity = await s.workshop({ late_submissions: true }, { due_at: inDays(1) })
    await s.phase(activity, 'submission')
    await s.submit(activity, student)
    await s.travel(inDays(2))
    await s.phase(activity, 'assessment')

    await expect(t.as(student).workshop.submissionForm({ activityId: activity.id, example: null })).rejects.toMatchObject(refused())
    await t.as(classmate).workshop.submit(work(activity, { title: 'Afterthought' }))
    const { rows } = await t.as(teacher).workshop.report({ activityId: activity.id })
    expect(rows.map((row) => [row.work?.title, row.work?.late])).toEqual([
      ['My essay', false],
      ['Afterthought', true],
    ])
  })

  test('handing in can start later than the phase', async () => {
    const { t, student } = s
    const activity = await s.workshop((await s.at({ submit_from: inDays(1) })) as object)
    await s.phase(activity, 'submission')
    const mine = t.as(student).workshop
    const home = await mine.home({ activityId: activity.id })
    expect(home.own?.canSubmit).toBe(false)
    expect(home.tasks.submission).toEqual([
      expect.objectContaining({ label: 'Hand in your work', state: 'todo' }),
      { label: expect.stringContaining('Open for submissions from: '), state: 'info' },
    ])
    await expect(mine.submissionForm({ activityId: activity.id, example: null })).rejects.toMatchObject(refused())
    await s.travel(inDays(2))
    await mine.submissionForm({ activityId: activity.id, example: null })
    expect((await mine.home({ activityId: activity.id })).own?.canSubmit).toBe(true)
  })
})

describe('examples', () => {
  test('come first when they must', async () => {
    const { t, teacher, student } = s
    const activity = await s.workshop({ examples_mode: 'before_submission' })
    const at = { activityId: activity.id }
    const [staff, mine] = [t.as(teacher).workshop, t.as(student).workshop]
    expect(await staff.submissionForm({ ...at, example: 'new' })).toMatchObject({ id: null, title: '', instructions: null })
    const { id } = await staff.saveExample({ ...work(activity, { title: 'Model essay' }), id: null })
    const [example] = await s.submissions(activity)
    expect(example?.example_number).toBe(1)
    const one = { ...at, id }
    const attempt = (api: typeof mine, points: number) => s.answers(activity, [points, points]).then((answers) => api.assess({ ...one, answers, feedback: `Points ${points}` }))
    await attempt(staff, 9)

    await s.phase(activity, 'submission')
    await expect(mine.submissionForm({ ...at, example: null })).rejects.toMatchObject(refused())
    expect(await mine.home(at)).toMatchObject({
      examples: { canEdit: false, list: [{ title: 'Model essay', done: false, open: true }] },
      tasks: { submission: [{ label: 'Assess the example submissions', state: 'todo' }, {}] },
    })
    const before = await mine.assessment(one)
    expect(before).toMatchObject({ own: null, reference: null, canAssess: true, work: { example: true, author: null } })
    expect(JSON.stringify(before)).not.toContain('Points 9')

    await attempt(mine, 4)
    expect(await mine.assessment(one)).toMatchObject({ own: { percent: 40, feedback: 'Points 4' }, reference: { percent: 90, feedback: 'Points 9' } })
    await mine.submissionForm({ ...at, example: null })
    expect((await mine.home(at)).examples?.list).toMatchObject([{ done: true, open: true }])

    // Practice never becomes a grade.
    await s.phase(activity, 'closed')
    expect(await s.db.selectFrom('grades').selectAll().execute()).toEqual([])
    expect((await s.assessments({ id })).map((row) => row.weight)).toEqual([1, 0])
  })

  test('that nobody tried are named as the reason', async () => {
    const { t, classmate } = s
    const activity = await s.workshop({ examples_mode: 'before_assessment' })
    await s.review(activity, await s.example(activity), s.teacher, [8, 6])
    const { id } = await s.submit(activity, s.student)
    await s.allocate(activity, { id }, classmate)
    await s.phase(activity, 'assessment')
    const theirs = t.as(classmate).workshop
    expect(await theirs.assessment({ activityId: activity.id, id })).toMatchObject({
      canAssess: false,
      refusal: 'Assess the example work first.',
      criteria: [],
      work: { body: 'Text of My essay' },
    })
    await expect(theirs.assess({ activityId: activity.id, id, answers: {}, feedback: '' })).rejects.toMatchObject(refused('Assess the example work first.'))
  })

  test('keep one reference for all staff', async () => {
    const { t } = s
    const other = await t.make.teacher(s.course)
    const activity = await s.workshop({ examples_mode: 'voluntary' })
    const { id } = await s.example(activity)
    const answers = await s.answers(activity, [5, 5])
    const one = { activityId: activity.id, id, answers, feedback: '' }
    await Promise.all([t.as(s.teacher).workshop.assess(one), t.as(other).workshop.assess(one)])
    expect(await s.assessments({ id })).toHaveLength(1)
    await t.as(s.teacher).workshop.saveExample({ ...work(activity, { title: 'Better' }), id })
    expect(await s.submissions(activity)).toMatchObject([{ title: 'Better', example_number: 1 }])
  })
})

describe('phases', () => {
  test('assessing keeps to its dates', async () => {
    const { t, classmate, student } = s
    const activity = await s.workshop()
    const { id } = await s.submit(activity, student)
    await s.allocate(activity, { id }, classmate)
    await s.phase(activity, 'assessment')
    const one = { activityId: activity.id, id }
    const theirs = t.as(classmate).workshop
    const refuses = async (message: string) => {
      expect(await theirs.assessment(one)).toMatchObject({ canAssess: false, refusal: message, work: { body: 'Text of My essay' }, criteria: [] })
      await expect(theirs.assess({ ...one, answers: await s.answers(activity, [5, 5]), feedback: '' })).rejects.toMatchObject(refused(message))
      expect((await s.assessments({ id }))[0]?.assessed_at).toBeNull()
    }
    await s.set(activity, { assess_from: inDays(1), assess_until: inDays(3) })
    const [until, between] = [inDays(4), inDays(2)]
    await refuses('Assessing has not started yet.')
    await s.travel(between)
    expect(await theirs.assessment(one)).toMatchObject({ canAssess: true, refusal: null })
    await s.travel(until)
    await refuses('The deadline for assessing has passed.')

    // The writer was never asked to assess this.
    await s.set(activity, { assess_until: null })
    await expect(t.as(student).workshop.assessment(one)).rejects.toMatchObject(notFound)
  })

  test('assessing does not start without a form that fits', async () => {
    const { t, teacher, classmate } = s
    const activity = await s.workshop({ auto_switch: true }, { due_at: inDays(1) })
    await s.set(activity, { strategy: 'rubric' })
    const { id } = await s.submit(activity, s.student)
    await s.allocate(activity, { id }, classmate)
    await s.phase(activity, 'submission')
    const staff = t.as(teacher).workshop

    expect((await staff.home({ activityId: activity.id })).tasks.setup).toContainEqual(
      expect.objectContaining({ label: 'Prepare the assessment form', state: 'todo', detail: 'The form does not fit the grading strategy. Complete it and save it again.' }),
    )
    await expect(staff.changePhase({ activityId: activity.id, to: 'assessment' })).rejects.toMatchObject(
      wrong({ phase: expect.stringContaining('finish the assessment form first') }),
    )
    await s.travel(inDays(2))
    await t.jobs.run('workshop-phases')
    expect((await s.workshopOf(activity)).phase).toBe('submission')

    // Someone who comes in anyway cannot save an assessment that means nothing.
    await s.set(activity, { phase: 'assessment' })
    const theirs = t.as(classmate).workshop
    expect(await theirs.assessment({ activityId: activity.id, id })).toMatchObject({ ready: false, criteria: [] })
    await expect(theirs.assess({ activityId: activity.id, id, answers: {}, feedback: '' })).rejects.toMatchObject(refused('The assessment form is not ready yet.'))

    await s.set(activity, { phase: 'submission' })
    for (const criterion of await s.criteria(activity)) for (const points of [0, 1]) await t.make.workshopLevel({ workshop_criterion_id: criterion.id, points })
    await t.jobs.run('workshop-phases')
    expect((await s.workshopOf(activity)).phase).toBe('assessment')
  })

  test('the next one starts by itself, once', async () => {
    const { t } = s
    const activity = await s.workshop({ auto_switch: true }, { due_at: inDays(1) })
    await s.phase(activity, 'submission')
    await t
      .as(s.teacher)
      .workshop.schedule({ activityId: activity.id, enabled: true, per: 'submission', count: 1, other_groups: false, replace: false, without_submission: false, self: false })
    await s.submit(activity, s.student)
    await s.submit(activity, s.classmate)
    // Opening the page changes nothing.
    await t.as(s.student).workshop.home({ activityId: activity.id })
    await t.jobs.run('workshop-phases')
    expect((await s.workshopOf(activity)).phase).toBe('submission')

    await s.travel(inDays(2))
    await Promise.all([phasesJob.run(systemContext(s.db), undefined), phasesJob.run(systemContext(s.db), undefined)])
    expect(await s.workshopOf(activity)).toMatchObject({
      phase: 'assessment',
      auto_switch: false,
      scheduled_allocation: { enabled: true, done_at: expect.any(String), result: { added: 2, missing: 0 } },
    })
    expect(await s.db.selectFrom('workshop_assessments').selectAll().execute()).toHaveLength(2)
    expect((await t.as(s.teacher).workshop.allocations({ activityId: activity.id })).plan).toMatchObject({ enabled: true, outcome: '2 allocations added.' })
    const changes = await s.db.selectFrom('audit_events').select('data').where('name', '=', 'workshop.phase_changed').orderBy('id').execute()
    expect(changes.map((one) => one.data)).toEqual([
      { old: 'setup', new: 'submission', automatic: false },
      { old: 'submission', new: 'assessment', automatic: true },
    ])

    await s.phase(activity, 'submission')
    await t.jobs.run('workshop-phases')
    expect((await s.workshopOf(activity)).phase).toBe('submission')
  })

  test('two teachers who close it at once send the grades once', async () => {
    const { t, teacher, student } = s
    const activity = await s.workshop()
    await s.review(activity, await s.submit(activity, student), s.classmate, [5, 5])
    await s.phase(activity, 'evaluation')
    const other = await t.make.teacher(s.course)
    await Promise.all([teacher, other].map((user) => t.as(user).workshop.changePhase({ activityId: activity.id, to: 'closed' })))
    await t.jobs.all()
    expect((await t.notices(student)).filter((one) => one.type === 'grade.released')).toHaveLength(1)
    expect(await s.db.selectFrom('audit_events').select('id').where('name', '=', 'workshop.phase_changed').execute()).toHaveLength(2)
  })

  test('reopening hides the grades again', async () => {
    const activity = await s.workshop()
    await s.review(activity, await s.submit(activity, s.student), s.classmate, [5, 5])
    await s.phase(activity, 'closed')
    expect([(await s.item(activity)).is_visible, (await s.second(activity))?.is_visible]).toEqual([true, true])
    await s.phase(activity, 'evaluation')
    expect([(await s.item(activity)).is_visible, (await s.second(activity))?.is_visible]).toEqual([false, false])
    expect((await s.t.as(s.student).workshop.home({ activityId: activity.id })).marks).toBeNull()
  })
})
