import { type AdminItem, defineModule } from '../../core/module.ts'
import { category, site } from '../../rights/index.ts'
import { directoryRouter } from './router.ts'

/** Without `can` only administrators see it. */
const forManagers: Pick<AdminItem, 'can'> = { can: (ctx) => site.manage(ctx) }
const forCategories: Pick<AdminItem, 'can'> = { can: (ctx) => category.create(ctx) }

export const directory = defineModule({
  name: 'directory',
  router: directoryRouter,
  notices: [{ key: 'account.message', group: 'System', label: 'Messages from the site administrators' }],
  menus: {
    admin: [
      { tab: 'Users', group: 'Accounts', label: 'Browse list of users', url: '/admin/users', order: 10, ...forManagers },
      { tab: 'Users', group: 'Accounts', label: 'Add a new user', url: '/admin/users/create', order: 20, ...forManagers },
      { tab: 'Users', group: 'Accounts', label: 'Upload users', url: '/admin/users/upload', order: 30, ...forManagers },
      { tab: 'Users', group: 'Accounts', label: 'Cohorts', url: '/admin/cohorts', order: 40, ...forManagers },
      { tab: 'Users', group: 'Accounts', label: 'User profile fields', url: '/admin/profile-fields', order: 50 },
      { tab: 'Users', group: 'Permissions', label: 'Site administrators', url: '/admin/administrators', order: 60 },
      { tab: 'Users', group: 'Permissions', label: 'Roles and what they can do', url: '/admin/roles', order: 70, ...forManagers },
      { tab: 'Users', group: 'Privacy and policies', label: 'Policies', url: '/admin/policies', order: 80 },
      { tab: 'Users', group: 'Privacy and policies', label: 'Data requests', url: '/admin/data-requests', order: 85 },
      { tab: 'Courses', group: 'Courses', label: 'Manage courses and categories', url: '/admin/courses', also: ['/admin/categories'], order: 10, ...forCategories },
      { tab: 'Courses', group: 'Courses', label: 'Add a category', url: '/admin/categories/create', order: 20, ...forCategories },
    ],
  },
})
