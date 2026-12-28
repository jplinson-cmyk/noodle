import { defineScreens } from '../../app/module.ts'

export default defineScreens({ routes: [{ path: '/admin/addons', page: () => import('./addons.tsx') }] })
