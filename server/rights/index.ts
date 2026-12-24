/**
 * Who may do what, one file per thing, each question with the same name everywhere:
 * allow(await course.update(ctx, theCourse)). `course.delete` and the like work as they stand.
 */
export * as activity from './activity.ts'
export { type Answer, allow, isYes, onlyAllowed } from './answer.ts'
export * as backup from './backup.ts'
export * as badge from './badge.ts'
export * as bookChapter from './book-chapter.ts'
export * as calendarEvent from './calendar-event.ts'
export * as category from './category.ts'
export * as cohort from './cohort.ts'
export * as conversation from './conversation.ts'
export * as course from './course.ts'
export * as discussion from './discussion.ts'
export * as enrolment from './enrolment.ts'
export { type ActivityRow, asPerson, type CourseRow, currentEnrolments, hasEnded, hasStarted, isCurrent } from './facts.ts'
export * as file from './file.ts'
export * as glossaryEntry from './glossary-entry.ts'
export * as grade from './grade.ts'
export * as gradeItem from './grade-item.ts'
export * as guests from './guests.ts'
export * as joining from './joining.ts'
export { coursesSharedWith } from './people-links.ts'
export * as post from './post.ts'
export * as quizAttempt from './quiz-attempt.ts'
export * as record from './record.ts'
export {
  type CourseRole,
  canMark,
  canTeach,
  enrolledRole,
  isAdmin,
  learnsIn,
  managesSite,
  ownGroupsOnly,
  roleIn,
  type SwitchedRole,
  startSwitch,
  stopSwitch,
  switchedRole,
} from './roles.ts'
export * as site from './site.ts'
export * as submission from './submission.ts'
export * as user from './user.ts'
export * as wikiPage from './wiki-page.ts'
export * as workshopSubmission from './workshop-submission.ts'
