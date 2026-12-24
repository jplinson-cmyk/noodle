import { defineModule } from '../../core/module.ts'
import { course } from '../../rights/index.ts'
import { http } from './files.ts'
import { ownData, resets } from './own-data.ts'
import { gradebookRouter } from './router.ts'

// The notice about a mark and the job that releases marks on time are in core/own.ts, with everything that writes grades.
export const gradebook = defineModule({
  name: 'gradebook',
  router: gradebookRouter,
  http,
  menus: {
    person: [{ label: 'Grades', url: '/grades', order: 30 }],
    course: [
      { label: 'Grades', url: '/courses/:course/grades', order: 30, can: course.viewGradebook },
      { label: 'Grades', url: '/courses/:course/my-grades', order: 30, can: course.viewOwnGradebook },
      { label: 'Learning outcomes', url: '/courses/:course/grades/outcomes', order: 110, more: true, can: course.viewOwnGrades },
    ],
    admin: [
      { tab: 'Grades', group: 'Grades', label: 'Scales', url: '/admin/scales', order: 10 },
      { tab: 'Grades', group: 'Grades', label: 'Grade letters', url: '/admin/grade-letters', order: 20 },
    ],
  },
  contentTables: {
    scales: ['courses', 'course_id'],
    grade_categories: ['courses', 'course_id'],
    grade_items: ['courses', 'course_id'],
    grade_letters: ['courses', 'course_id'],
    outcomes: ['courses', 'course_id'],
    activity_outcome: ['activities', 'activity_id'],
  },
  peopleTables: { grades: ['grade_items', 'grade_item_id'] },
  ownData,
  resets,
})
