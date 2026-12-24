import { z } from 'zod'
import { type Activity, type ActivityType, defineActivityType } from '../../server/core/activities.ts'
import { courseRules } from '../../server/core/course-rules.ts'
import * as gradebook from '../../server/core/gradebook.ts'
import { defineModule, install, type Module } from '../../server/core/module.ts'
import { courseNote } from '../../server/core/notify.ts'
import { core } from '../../server/core/own.ts'
import { makeScene, pageType } from '../course/scene.ts'
import type { Given, Row } from '../kit/index.ts'

/** What the quiz itself says, as percentages by person. A quiz works its marks out from the attempts. */
export const quizScores = new Map<number, number>()

const plain = { description: '', icon: 'star', defaults: {}, settings: z.object({}), load: async () => ({}), save: async () => {}, category: 'assessment', graded: true } as const
const quiz: ActivityType & { rescore: gradebook.Rescore } = {
  ...defineActivityType({ ...plain, key: 'quiz', label: 'Quiz', readsEarly: true, completionRules: ['none', 'graded', 'passed'] }),
  async rescore(ctx, activity, userId) {
    const item = await gradebook.itemFor(ctx, activity)
    for (const [id, percent] of quizScores) if (userId === undefined || userId === id) await gradebook.record(ctx, item, id, (percent * item.max_points) / 100)
  },
}
const types = defineModule({
  name: 'test-grades',
  activityTypes: [pageType, quiz, defineActivityType({ ...plain, key: 'assignment', label: 'Assignment', completionRules: ['none', 'submitted', 'graded', 'passed'] })],
  notices: [gradebook.gradeReleased, courseNote],
  jobs: gradebook.gradeJobs,
})

/** The core, what the gradebook adds to it, and two activity types that are graded. */
export const setModules = (...more: Module[]): void => install([core, courseRules, types, ...more])

/** A course with a teacher and a student, and the gradebook as the teacher uses it. */
export async function makeGrades() {
  setModules()
  quizScores.clear()
  const s = await makeScene()
  const { t, course, teacher, student } = s

  const find = (id: number) => gradebook.findItem(s.as(teacher), id)
  return {
    ...s,
    find,
    /** An item without an activity. */
    item: async (given: Given<'grade_items'> = {}) => find((await t.make.gradeItem({ course_id: course.id, ...given })).id),
    graded: async (type: 'assignment' | 'quiz', given: Given<'activities'> = {}) => {
      const activity = (await t.make[type]({ course_id: course.id, section_id: s.section.id, ...given })) as Activity
      return { activity, item: await gradebook.itemFor(s.as(teacher), activity) }
    },
    /** Read again, as the next request does it. Marked by the teacher. */
    mark: async (item: { id: number }, points: number | null, more: gradebook.Marking & { of?: Row<'users'> } = {}) =>
      gradebook.record(s.as(teacher), await find(item.id), (more.of ?? student).id, points, { markerId: teacher.id, ...more }),
    /** The activity gives a mark itself. */
    automatic: async (item: { id: number }, points: number | null, of = student) => gradebook.record(s.as(null), await find(item.id), of.id, points),
    grade: (item: { id: number }, of = student) => t.db.selectFrom('grades').selectAll().where('grade_item_id', '=', item.id).where('user_id', '=', of.id).executeTakeFirst(),
    total: (releasedOnly: boolean, of = student) => gradebook.total(s.as(teacher), course.id, of.id, releasedOnly),
    /** Whoever was told that a mark is ready, once for each time. */
    async told() {
      await t.jobs.all()
      const rows = await t.db.selectFrom('notifications').select('notifiable_id').where('type', '=', 'grade.released').where('notifiable_type', '=', 'user').execute()
      return rows.map((row) => row.notifiable_id)
    },
  }
}
export type Grades = Awaited<ReturnType<typeof makeGrades>>
