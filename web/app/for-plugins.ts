import * as query from '@tanstack/react-query'
import * as react from 'react'
import * as jsx from 'react/jsx-runtime'
import * as reactRouter from 'react-router'
import * as zod from 'zod'
import * as course from '../../shared/course.ts'
import * as files from '../../shared/files.ts'
import * as grades from '../../shared/grades.ts'
import * as time from '../../shared/time.ts'
import * as ui from '../ui/index.ts'
import * as activity from './activity.tsx'
import * as address from './address.ts'
import * as failure from './failure.ts'
import * as frame from './frame.tsx'
import * as module from './module.ts'
import * as plugins from './plugins.ts'
import * as start from './start.ts'
import * as unsaved from './unsaved.ts'
import * as upload from './upload.ts'

/** Everything that the screens of a plugin share with the program, so there is one React and one kit. dev/addons.ts reads the names here and refuses any other import. */
export const shared = {
  react,
  'react/jsx-runtime': jsx,
  'react-router': reactRouter,
  '@tanstack/react-query': query,
  zod,
  'shared/course.ts': course,
  'shared/files.ts': files,
  'shared/grades.ts': grades,
  'shared/time.ts': time,
  'web/ui/index.ts': ui,
  'web/app/activity.tsx': activity,
  'web/app/address.ts': address,
  'web/app/failure.ts': failure,
  'web/app/frame.tsx': frame,
  'web/app/module.ts': module,
  'web/app/plugins.ts': plugins,
  'web/app/start.ts': start,
  'web/app/unsaved.ts': unsaved,
  'web/app/upload.ts': upload,
}
