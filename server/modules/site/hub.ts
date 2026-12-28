import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { config, root } from '../../config.ts'
import type { PersonContext } from '../../core/context.ts'
import { adminMenu } from '../../core/menus.ts'
import { settings } from '../../core/settings.ts'
import { isAdmin } from '../../rights/index.ts'
import { failingChecks } from './checks.ts'

const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }

/** Every page of Site administration that this person may open. The browser puts them under tabs and searches them. */
export const hub = async (ctx: PersonContext) => ({
  menu: await adminMenu(ctx),
  version,
  /** Only administrators find settings. The help of one of them says how much the server takes. */
  serverMb: isAdmin(ctx.user) ? config.maxUploadMb : null,
})

export type Notice = { tone: 'info' | 'warning' | 'danger'; title: string; text: string; url: string }

/** What an administrator should look at. The order is that of Noodle 1. */
export async function notices(ctx: PersonContext): Promise<Notice[]> {
  const { requests, drafts } = await ctx.db
    .selectNoFrom((e) => [
      e.selectFrom('data_requests').where('status', '=', 'pending').select(e.fn.countAll<number>().as('n')).as('requests'),
      e.selectFrom('policies').where('status', '=', 'draft').select(e.fn.countAll<number>().as('n')).as('drafts'),
    ])
    .executeTakeFirstOrThrow()
  const list: Notice[] = []
  if (await settings.get(ctx, 'maintenance_mode')) {
    list.push({ tone: 'warning', title: 'Maintenance mode', text: 'It is on. Only administrators can use the site.', url: '/admin/settings/maintenance' })
  }
  for (const { status, title, detail, url } of await failingChecks(ctx)) {
    list.push({ tone: status === 'critical' ? 'danger' : 'warning', title, text: detail, url: url ?? '/admin/security-checks' })
  }
  if (Number(requests) > 0) {
    const text = Number(requests) === 1 ? '1 data request is waiting for an answer.' : `${requests} data requests are waiting for an answer.`
    list.push({ tone: 'info', title: 'Data requests', text, url: '/admin/data-requests' })
  }
  if (Number(drafts) > 0) {
    const text = Number(drafts) === 1 ? '1 policy is a draft, so nobody is asked to agree to it.' : `${drafts} policies are drafts, so nobody is asked to agree to them.`
    list.push({ tone: 'info', title: 'Policies', text, url: '/admin/policies' })
  }
  return list
}
