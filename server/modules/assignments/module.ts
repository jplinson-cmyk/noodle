import { defineModule } from '../../core/module.ts'
import { addresses } from './download.ts'
import { notices } from './notices.ts'
import { ownData } from './own-data.ts'
import { remind } from './reminders.ts'
import { assignmentsRouter } from './router.ts'
import { assignmentType } from './type.ts'

export const assignments = defineModule({
  name: 'assignments',
  router: assignmentsRouter,
  activityTypes: [assignmentType],
  http: addresses,
  jobs: [remind],
  notices,
  contentTables: {
    assignments: ['activities', 'activity_id'],
    grading_forms: ['activities', 'activity_id'],
    grading_criteria: ['grading_forms', 'grading_form_id'],
    grading_levels: ['grading_criteria', 'grading_criterion_id'],
    grading_comments: ['grading_forms', 'grading_form_id'],
  },
  peopleTables: {
    assignment_overrides: ['activities', 'activity_id'],
    assignment_participants: ['activities', 'activity_id'],
    submissions: ['activities', 'activity_id'],
    submission_comments: ['submissions', 'submission_id'],
    grading_results: ['submissions', 'submission_id'],
  },
  ownData,
})
