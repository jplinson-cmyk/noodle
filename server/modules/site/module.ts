import { settingsPages } from '../../../shared/settings-pages.ts'
import { config } from '../../config.ts'
import { type AdminItem, defineModule } from '../../core/module.ts'
import { site as rights } from '../../rights/index.ts'
import { serveLogs } from './logs.ts'
import { siteRouter } from './router.ts'

const settingsPage = ([name, { tab, group, label, order }]: [string, ReturnType<typeof settingsPages>[string]]): AdminItem => ({
  tab: tab as AdminItem['tab'],
  group,
  label,
  order,
  url: `/admin/settings/${name}`,
})

export const site = defineModule({
  name: 'site',
  router: siteRouter,
  http: serveLogs,
  menus: {
    admin: [
      ...Object.entries(settingsPages(config.maxUploadMb)).map(settingsPage),
      { tab: 'Plugins', group: 'Activities', label: 'Activity types', url: '/admin/activity-types', order: 10 },
      { tab: 'Reports', group: 'Reports', label: 'Logs', url: '/admin/audit', order: 10, can: rights.viewAuditLog },
      { tab: 'Reports', group: 'Reports', label: 'Setting changes', url: '/admin/setting-changes', order: 20, can: rights.viewAuditLog },
      { tab: 'Reports', group: 'Reports', label: 'Security checks', url: '/admin/security-checks', order: 30 },
      { tab: 'Server', group: 'Email', label: 'Test outgoing email', url: '/admin/mail', order: 11 },
      { tab: 'Server', group: 'Server', label: 'Scheduled tasks', url: '/admin/tasks', order: 30 },
    ],
  },
})
