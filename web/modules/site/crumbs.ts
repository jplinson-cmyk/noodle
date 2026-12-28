import type { Crumb } from '../../ui/page.tsx'

/** Site administration / Reports / Logs */
export const adminCrumbs = (tab: string, label: string): Crumb[] => [
  { label: 'Site administration', to: '/admin' },
  { label: tab, to: `/admin?tab=${tab.toLowerCase()}` },
  { label },
]
