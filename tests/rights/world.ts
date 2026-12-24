import type { Updateable } from 'kysely'
import type { Context } from '../../server/core/context.ts'
import type { DB } from '../../server/db/types.ts'
import type { Answer } from '../../server/rights/index.ts'
import { type Given, type Kit, makeKit, type Row } from '../kit/index.ts'

export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000)
export const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000)

/** One request of this person. */
export const as = (t: Kit, user: Row<'users'>): Context => ({ ...t.ctx, memo: new Map(), user, session: { id: 'x', user_id: user.id, data: {} } })

/** A course with one person of every kind, plus a teacher of another course. */
export async function makeWorld() {
  const t = await makeKit()
  const { make, db } = t
  const course = await make.course()
  const student = await make.student(course)
  const people = {
    admin: await make.administrator(),
    manager: await make.manager(),
    teacher: await make.teacher(course),
    assistant: await make.assistant(course),
    student,
    other: await make.user(),
    'teacher elsewhere': await make.teacher(await make.course()),
  }
  const inCourse = (given: Given<'activities'>) => ({ course_id: course.id, ...given })

  return {
    t,
    make,
    course,
    student,
    people,
    /** Changes the shared course. */
    async courseWith(values: Updateable<DB['courses']>) {
      return db.updateTable('courses').set(values).where('id', '=', course.id).returningAll().executeTakeFirstOrThrow()
    },
    enrolmentOf: (user: { id: number }) => db.selectFrom('enrolments').selectAll().where('course_id', '=', course.id).where('user_id', '=', user.id).executeTakeFirstOrThrow(),
    page: (given: Given<'activities'> = {}) => make.page(inCourse(given)),
    assignment: (given: Given<'activities'> = {}) => make.assignment(inCourse(given)),
    quiz: (given: Given<'activities'> = {}, settings: Given<'quizzes'> = {}) => make.quiz(inCourse(given), settings),
    forum: (given: Given<'activities'> = {}, settings: Given<'forums'> = {}) => make.forum(inCourse(given), settings),
    database: (settings: Given<'record_sets'> = {}, given: Given<'activities'> = {}) => make.database(inCourse(given), settings),
    /** Work of the student. */
    async submission(state: 'draft' | 'submitted' | 'marked' = 'draft', { activity = {}, released = true }: { activity?: Given<'activities'>; released?: boolean } = {}) {
      const { id } = await make.assignment(inCourse(activity))
      await db.updateTable('grade_items').set({ is_visible: released }).where('activity_id', '=', id).execute()
      return make.submission({ activity_id: id, user_id: student.id, status: state })
    },
    /** An attempt of the student. */
    async attempt(
      status: string,
      {
        settings = {},
        activity = {},
        given = {},
        released = true,
      }: { settings?: Given<'quizzes'>; activity?: Given<'activities'>; given?: Given<'quiz_attempts'>; released?: boolean } = {},
    ) {
      const { id } = await make.quiz(inCourse(activity), settings)
      await db.updateTable('grade_items').set({ is_visible: released }).where('activity_id', '=', id).execute()
      return make.quizAttempt({ activity_id: id, user_id: student.id, status, submitted_at: status === 'in_progress' ? null : new Date(), ...given })
    },
    gradeItem: (given: Given<'grade_items'> = {}) => make.gradeItem({ course_id: course.id, ...given }),
    grade: async (item: Given<'grade_items'> = {}) => make.grade({ grade_item_id: (await make.gradeItem({ course_id: course.id, ...item })).id, user_id: student.id }),
    async discussion(given: Given<'discussions'> = {}, activity: Given<'activities'> = {}, settings: Given<'forums'> = {}) {
      return make.discussion({ activity_id: (await make.forum(inCourse(activity), settings)).id, ...given })
    },
    /** An answer of this person to the first post. */
    async reply(by: { id: number }, { discussion = {}, settings = {}, post = {} }: { discussion?: Given<'discussions'>; settings?: Given<'forums'>; post?: Given<'posts'> } = {}) {
      const { id } = await make.discussion({ activity_id: (await make.forum(inCourse({}), settings)).id, ...discussion })
      const first = await make.post({ discussion_id: id })
      return make.post({ discussion_id: id, parent_id: first.id, user_id: by.id, ...post })
    },
    /** An entry the student wrote. */
    async glossaryEntry(given: Given<'glossary_entries'> = {}, settings: Given<'glossaries'> = {}, activity: Given<'activities'> = {}) {
      const { id } = await make.glossary(inCourse(activity), settings)
      return make.glossaryEntry({ activity_id: id, user_id: student.id, ...given })
    },
    async record(by: { id: number }, settings: Given<'record_sets'> = {}) {
      const { id } = await make.database(inCourse({}), settings)
      return make.record({ activity_id: id, user_id: by.id, is_approved: !settings.needs_approval })
    },
    /** A page the teacher wrote, in the shared wiki or in the own one of a classmate. */
    async wikiPage(settings: Given<'wikis'> = {}, activity: Given<'activities'> = {}) {
      const { id } = await make.wiki(inCourse(activity), settings)
      const space = settings.mode === 'individual' ? `u${(await make.student(course)).id}` : 'all'
      return make.wikiPage({ activity_id: id, space })
    },
    /** Work handed in by the student, or by somebody else. */
    async workshopWork(phase: string, by: { id: number } = student) {
      const { id } = await make.workshop(inCourse({}), { phase })
      return make.workshopSubmission({ activity_id: id, user_id: by.id })
    },
    classmate: () => make.student(course),
    async talk(one: { id: number }, two: { id: number }) {
      const conversation = await make.conversation()
      for (const { id } of [one, two]) await make.conversationMember({ conversation_id: conversation.id, user_id: id })
      return conversation
    },
    activityOf: ({ activity_id }: { activity_id: number }) => db.selectFrom('activities').selectAll().where('id', '=', activity_id).executeTakeFirstOrThrow(),
  }
}

export type World = Awaited<ReturnType<typeof makeWorld>>

/** Y yes, f seen but not allowed (403), n does not exist for them (404). */
export const letter = (answer: Answer): string => (answer === 'yes' ? 'Y' : answer === 'missing' ? 'n' : 'f')

/** One letter for each person: administrator, manager, teacher, assistant, student, somebody else, and a teacher of another course, who is like somebody else. */
export async function letters(world: World, ask: (ctx: Context, user: Row<'users'>) => Promise<Answer>): Promise<string> {
  let answers = ''
  for (const user of Object.values(world.people)) answers += letter(await ask(as(world.t, user), user))
  return answers
}
