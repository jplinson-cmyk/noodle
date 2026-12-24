import { courseRules } from '../core/course-rules.ts'
import { install, type Module } from '../core/module.ts'
import { core } from '../core/own.ts'
import { router } from '../core/trpc.ts'
import { accounts } from './accounts/module.ts'
import { addons } from './addons/module.ts'
import { assignments } from './assignments/module.ts'
import { backups } from './backups/module.ts'
import { content } from './content/module.ts'
import { courses } from './courses/module.ts'
import { directory } from './directory/module.ts'
import { feedback } from './feedback/module.ts'
import { forums } from './forums/module.ts'
import { gradebook } from './gradebook/module.ts'
import { groups } from './groups/module.ts'
import { home } from './home/module.ts'
import { knowledge } from './knowledge/module.ts'
import { lesson } from './lesson/module.ts'
import { lti } from './lti/module.ts'
import { messages } from './messages/module.ts'
import { people } from './people/module.ts'
import { questions } from './questions/module.ts'
import { quizzes } from './quizzes/module.ts'
import { records } from './records/module.ts'
import { reports } from './reports/module.ts'
import { resources } from './resources/module.ts'
import { site } from './site/module.ts'
import { workshop } from './workshop/module.ts'

/** Every module of the server side. A builder fills server/modules/{name}/ and never edits this list. */
export const modules = [
  accounts,
  addons,
  assignments,
  backups,
  content,
  courses,
  directory,
  feedback,
  forums,
  gradebook,
  groups,
  home,
  knowledge,
  lesson,
  lti,
  messages,
  people,
  questions,
  quizzes,
  records,
  reports,
  resources,
  site,
  workshop,
] satisfies Module[]

/** The API as the browser knows it. Plugins come on top when the program starts, see apiRouter() in app.ts. */
const appRouter = router({
  core: core.router,
  accounts: accounts.router,
  addons: addons.router,
  assignments: assignments.router,
  backups: backups.router,
  content: content.router,
  courses: courses.router,
  directory: directory.router,
  feedback: feedback.router,
  forums: forums.router,
  gradebook: gradebook.router,
  groups: groups.router,
  home: home.router,
  knowledge: knowledge.router,
  lesson: lesson.router,
  lti: lti.router,
  messages: messages.router,
  people: people.router,
  questions: questions.router,
  quizzes: quizzes.router,
  records: records.router,
  reports: reports.router,
  resources: resources.router,
  site: site.router,
  workshop: workshop.router,
})
export type AppRouter = typeof appRouter

const own: Module[] = [core, courseRules, ...modules]
install(own)

/** Puts plugins next to the modules of the program: before the web program or the worker starts. */
export const addPlugins = (plugins: Module[]): void => install([...own, ...plugins])
