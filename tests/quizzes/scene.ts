import type { PersonContext } from '../../server/core/context.ts'
import { stampOf } from '../../server/modules/quizzes/answers.ts'
import type { Answer, Attempt } from '../../server/modules/quizzes/rows.ts'
import type { Response } from '../../shared/questions.ts'
import { type Given, makeKit, type questionKinds, type Row } from '../kit/index.ts'

type Kind = keyof typeof questionKinds
type Person = Row<'users'>

/** The right answer to each kind of question the kit makes. */
export const right = {
  single_choice: { selected: ['a1'] },
  multiple_choice: { selected: ['a1', 'a2'] },
  true_false: { selected: ['true'] },
  short_answer: { text: 'Paris' },
  numeric: { text: '3.14' },
  matching: { pairs: { s1: 'o1', s2: 'o2' } },
  essay: { text: 'Because the axis is tilted.' },
} satisfies Partial<Record<Kind, Response>>

/** A course with a teacher and a student on a clock that stands still, and short ways to make a quiz and go through it. */
export async function makeScene() {
  const t = await makeKit()
  await t.at('2026-02-04 10:00')
  const course = await t.make.course({ completion_enabled: true, starts_at: null, ends_at: null, title: 'Astronomy', code: 'AST-1' })
  const teacher = await t.make.teacher(course, { name: 'Theo Teacher' })
  const student = await t.make.student(course, { name: 'Ada Lovelace' })

  /** Four questions that mark themselves, one mark each. With kinds: these instead, or none. */
  async function quiz(settings: Given<'quizzes'> = {}, activity: Given<'activities'> = {}, kinds: Kind[] = ['single_choice', 'multiple_choice', 'short_answer', 'numeric']) {
    const made = await t.make.quiz({ course_id: course.id, title: 'Week one', ...activity }, settings)
    for (const kind of kinds) await t.make.questionIn(made, kind)
    return made
  }
  const attempt = async (id: number) => (await t.db.selectFrom('quiz_attempts').selectAll().where('id', '=', id).executeTakeFirstOrThrow()) as Attempt
  const answers = async (attemptId: number) =>
    (await t.db.selectFrom('quiz_answers').selectAll().where('quiz_attempt_id', '=', attemptId).orderBy('position').execute()) as Answer[]
  async function answer(attemptId: number, kind: string): Promise<Answer> {
    const one = (await answers(attemptId)).find(({ question }) => question.type === kind)
    if (!one) throw new Error(`The attempt has no ${kind} question.`)
    return one
  }

  const start = async ({ id }: { id: number }, person: Person = student, password = ''): Promise<number> =>
    (await t.as(person).quizzes.start({ activityId: id, password })).attemptId
  /** As a page does that has seen the last saved answer. */
  async function save(attemptId: number, kind: string, response: Partial<Response> | null, person: Person = student) {
    const { id, response: before } = await answer(attemptId, kind)
    return t.as(person).quizzes.save({ id: attemptId, answerId: id, response, stamp: stampOf(before) })
  }
  const submit = (attemptId: number, person: Person = student) => t.as(person).quizzes.submit({ id: attemptId })
  /** An attempt with every answer right, handed in. */
  async function finished(quiz: { id: number }, person: Person = student, given?: Partial<Record<Kind, Partial<Response>>>): Promise<number> {
    const id = await start(quiz, person)
    for (const { question } of await answers(id)) {
      const response = given ? given[question.type as Kind] : (right as Partial<Record<Kind, Response>>)[question.type as Kind]
      if (response) await save(id, question.type, response, person)
    }
    await submit(id, person)
    return id
  }

  /** The grade in the gradebook. */
  const gradeOf = async ({ id }: { id: number }, person: Person = student): Promise<number | null> =>
    (
      await t.db
        .selectFrom('grades')
        .innerJoin('grade_items', 'grade_items.id', 'grades.grade_item_id')
        .select('points')
        .where('grade_items.activity_id', '=', id)
        .where('grades.user_id', '=', person.id)
        .executeTakeFirst()
    )?.points ?? null
  const completions = async ({ id }: { id: number }): Promise<number> => (await t.db.selectFrom('activity_completions').select('id').where('activity_id', '=', id).execute()).length
  const teacherCtx = (): Promise<PersonContext> => t.ctxOf(teacher)

  return { t, course, teacher, student, quiz, attempt, answers, answer, start, save, submit, finished, gradeOf, completions, teacherCtx }
}

/** Every review column with these parts and no others. */
export const showing = (...parts: string[]) => {
  const grid = Object.fromEntries(['attempt', 'correct', 'marks', 'specific', 'general', 'answer', 'overall'].map((part) => [part, parts.includes(part)]))
  return { during: grid, immediately: grid, open: grid, closed: grid }
}
