import type { Screens } from '../app/module.ts'
import accounts from './accounts/index.tsx'
import addons from './addons/index.tsx'
import assignments from './assignments/index.tsx'
import backups from './backups/index.tsx'
import content from './content/index.tsx'
import courses from './courses/index.tsx'
import directory from './directory/index.tsx'
import feedback from './feedback/index.tsx'
import forums from './forums/index.tsx'
import gradebook from './gradebook/index.tsx'
import groups from './groups/index.tsx'
import home from './home/index.tsx'
import knowledge from './knowledge/index.tsx'
import lesson from './lesson/index.tsx'
import lti from './lti/index.tsx'
import messages from './messages/index.tsx'
import people from './people/index.tsx'
import questions from './questions/index.tsx'
import quizzes from './quizzes/index.tsx'
import records from './records/index.tsx'
import reports from './reports/index.tsx'
import resources from './resources/index.tsx'
import site from './site/index.tsx'
import workshop from './workshop/index.tsx'

/** Every module of the browser side. A builder fills web/modules/{name}/index.tsx and never edits this list. */
export const modules: Screens[] = [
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
]
