import { router } from '../../core/trpc.ts'
import { cohortsRouter } from './cohorts.ts'
import { fieldsRouter } from './fields.ts'
import { policiesRouter } from './policies.ts'
import { requestsRouter } from './requests.ts'
import { rolesRouter } from './roles.ts'
import { categoriesRouter, coursesRouter } from './structure.ts'
import { uploadRouter } from './upload.ts'
import { usersRouter } from './users.ts'

export const directoryRouter = router({
  users: usersRouter,
  upload: uploadRouter,
  cohorts: cohortsRouter,
  fields: fieldsRouter,
  roles: rolesRouter,
  policies: policiesRouter,
  requests: requestsRouter,
  categories: categoriesRouter,
  courses: coursesRouter,
})
