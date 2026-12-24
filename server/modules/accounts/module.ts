import { defineJob } from '../../core/jobs.ts'
import { defineModule } from '../../core/module.ts'
import { forgetOldSessions } from '../../core/session.ts'
import { expireJob, exportJob, serveExports } from './data-requests.ts'
import { ownData } from './export.ts'
import { accountMail } from './mails.ts'
import { hasPolicies } from './policies.ts'
import { nextStep } from './ready.ts'
import { accountsRouter } from './router.ts'

export const accounts = defineModule({
  name: 'accounts',
  router: accountsRouter,
  http: serveExports,
  jobs: [accountMail, exportJob, expireJob, defineJob({ name: 'accounts.old-sessions', every: '20 3 * * *', run: forgetOldSessions })],
  notices: [{ key: 'account.data_ready', group: 'System', label: 'Your data is ready to download' }],
  menus: {
    person: [
      { label: 'Preferences', url: '/user/preferences', order: 100 },
      { label: 'Two-step sign-in', url: '/account/two-step', order: 110 },
      { label: 'Your data', url: '/account/data', order: 120 },
    ],
  },
  nextStep,
  start: async (ctx) => ({ hasPolicies: await hasPolicies(ctx) }),
  ownData,
})
