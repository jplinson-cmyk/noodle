import { sql } from 'kysely'
import { beforeAll, expect, test } from 'vitest'
import { config } from '../../server/config.ts'
import { demo } from '../../server/demo.ts'
import { kindOf, tablesOf } from '../../server/modules/backups/tables.ts'
import { type Kit, makeKit } from '../kit/index.ts'
import { pack, rowsIn, unpack } from './kit.ts'

/** The demo data has a course with every kind of activity, and work of students in it. */
let t: Kit
beforeAll(async () => {
  t = await makeKit()
  await demo(t.db, config.storage)
  await addTheRest()
}, 60_000)

/** What the demo data does not have. */
async function addTheRest(): Promise<void> {
  const first = async (table: 'submissions' | 'questions' | 'posts' | 'discussions' | 'workshop_criteria') =>
    (await t.db.selectFrom(table).select('id').orderBy('id').executeTakeFirstOrThrow()).id
  const activity = (type: string) => t.db.selectFrom('activities').selectAll().where('type', '=', type).orderBy('id').executeTakeFirstOrThrow()
  const { id: user_id } = await t.db.selectFrom('users').select('id').where('email', '=', 'student1@noodle.test').executeTakeFirstOrThrow()
  const essay = await activity('assignment')
  const { course_id } = essay

  await t.make.scale({ course_id })
  await t.make.gradeLetter({ course_id })
  await t.make.questionTag({ question_id: await first('questions') })
  await t.make.quizFeedbackBand({ activity_id: (await activity('quiz')).id })
  await t.make.workshopLevel({ workshop_criterion_id: await first('workshop_criteria') })
  await t.make.assignmentParticipant({ activity_id: essay.id, user_id })
  await t.make.submissionComment({ submission_id: await first('submissions'), user_id })
  await t.make.postRating({ post_id: await first('posts'), user_id })
  await t.make.discussionSubscription({ discussion_id: await first('discussions'), user_id })
  await t.make.forumSubscription({ activity_id: (await activity('forum')).id, user_id })
  await t.make.lti({ course_id, section_id: essay.section_id }, { lti_tool_id: (await t.make.ltiTool({ course_id: null })).id })

  const entry = await t.db.selectFrom('glossary_entries').select(['id', 'activity_id']).orderBy('id').executeTakeFirstOrThrow()
  const kind = await t.make.glossaryCategory({ activity_id: entry.activity_id })
  await t.make.glossaryCategoryEntry({ glossary_category_id: kind.id, glossary_entry_id: entry.id })
  await t.make.glossaryComment({ glossary_entry_id: entry.id, user_id })

  const page = await t.db.selectFrom('lesson_pages').select(['id', 'activity_id']).orderBy('id').executeTakeFirstOrThrow()
  const attempt = await t.make.lessonAttempt({ activity_id: page.activity_id, user_id, lesson_page_id: page.id })
  await t.make.lessonAnswer({ lesson_attempt_id: attempt.id, lesson_page_id: page.id })

  const { id: submission_id, activity_id } = await t.db.selectFrom('submissions').select(['id', 'activity_id']).orderBy('id').executeTakeFirstOrThrow()
  const form = (await t.db.selectFrom('grading_forms').select('id').where('activity_id', '=', activity_id).executeTakeFirst()) ?? (await t.make.gradingForm({ activity_id }))
  await t.make.gradingComment({ grading_form_id: form.id })
  const criterion = await t.make.gradingCriterion({ grading_form_id: form.id })
  const level = await t.make.gradingLevel({ grading_criterion_id: criterion.id })
  await t.make.gradingResult({ submission_id, grading_criterion_id: criterion.id, grading_level_id: level.id })
}

/** How many rows of each table hang on a course, and how many files on them. */
async function counts(courseId: number): Promise<Record<string, number>> {
  const ids = new Map([['courses', [courseId]]])
  const result: Record<string, number> = {}
  for (const { name, parent, columns } of await tablesOf(t.ctx, true)) {
    if (!parent) continue
    const own = columns.has('id') ? 'id' : parent[1]
    const { rows } = await sql<{ id: number }>`select ${sql.ref(own)} as id from ${sql.table(name)} where ${sql.ref(parent[1])} = any(${ids.get(parent[0]) ?? []})
      ${['sections', 'activities', 'grade_items'].includes(name) ? sql`and deleted_at is null` : sql``} ${name === 'calendar_events' ? sql`and type = 'course'` : sql``}`.execute(
      t.db,
    )
    const found = rows.map((row) => row.id)
    ids.set(name, found)
    result[name] = found.length
    if (found.length === 0 || own !== 'id') continue
    const files = await t.db.selectFrom('files').select('id').where('attachable_type', '=', kindOf(name)).where('attachable_id', 'in', found).execute()
    if (files.length > 0) result[`files of ${name}`] = files.length
  }
  return result
}

test('every course of the demo data comes back whole as a new draft, and nothing in it has to be checked by hand', { timeout: 120_000 }, async () => {
  const admin = await t.db.selectFrom('users').selectAll().where('email', '=', 'admin@noodle.test').executeTakeFirstOrThrow()
  const courses = await t.db.selectFrom('courses').select(['id', 'title']).where('deleted_at', 'is', null).orderBy('id').execute()
  const activitiesOf = (id: number) => t.db.selectFrom('activities').selectAll().where('course_id', '=', id).orderBy('id').execute()
  const total: Record<string, number> = {}
  for (const { id, title } of courses) {
    const [original, before] = [await activitiesOf(id), await counts(id)]
    const file = await pack(t, { id })
    const { copy, notes } = await unpack(t, file, admin)
    expect(copy).toMatchObject({ title: 'Copy', is_published: false })
    // A tool of the whole site becomes one of the course, because this site may not have it.
    const tools = (await rowsIn(file, 'lti_tools')).length
    expect({ title, notes, rows: await counts(copy.id) }).toEqual({
      title,
      notes: { missing_people: 0, missing_files: 0, check: [], checks: 0 },
      rows: { ...before, lti_tools: tools },
    })
    for (const [name, count] of Object.entries({ ...before, lti_tools: tools })) total[name] = (total[name] ?? 0) + count

    expect(await activitiesOf(id)).toEqual(original)
    // The same people, and whoever restored it: the calendar events of the copy are theirs.
    const people = async (file: string) => new Set([...(await rowsIn(file, 'users')).map((row) => row.email), admin.email])
    expect(await people(await pack(t, copy))).toEqual(await people(file))
    const elsewhere = t.db
      .selectFrom('activities')
      .innerJoin('sections', 'sections.id', 'section_id')
      .where('activities.course_id', '=', copy.id)
      .where('sections.course_id', '<>', copy.id)
    expect(await elsewhere.select('activities.id').execute()).toEqual([])
  }
  // So every table was in it.
  expect(Object.keys(total).filter((name) => total[name] === 0)).toEqual([])
})
