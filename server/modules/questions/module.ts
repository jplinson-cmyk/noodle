import { defineModule } from '../../core/module.ts'
import { course } from '../../rights/index.ts'
import { questionsRouter } from './router.ts'

export const questions = defineModule({
  name: 'questions',
  router: questionsRouter,
  menus: {
    course: [{ label: 'Question bank', url: '/courses/:course/questions', order: 70, more: true, can: course.update }],
  },
  /** What a quiz contains belongs to the module quizzes. */
  contentTables: {
    question_categories: ['courses', 'course_id'],
    questions: ['question_categories', 'category_id'],
    question_versions: ['questions', 'question_id'],
    question_tags: ['questions', 'question_id'],
  },
})
