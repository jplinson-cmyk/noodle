import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { addonId, changeForm, changes, installForm } from '../../../shared/addons.ts'
import { config } from '../../config.ts'
import type { PersonContext } from '../../core/context.ts'
import { fieldErrors, found } from '../../core/errors.ts'
import { onDisk, opened } from '../../core/files.ts'
import { limit } from '../../core/limits.ts'
import { always, person, router } from '../../core/trpc.ts'
import { allow, site } from '../../rights/index.ts'
import { checkCurrentPassword } from '../accounts/passwords.ts'
import { activitiesOf, install, remove, turnOff, turnOn } from './installer.ts'
import { addonList } from './list.ts'
import { boot, isInside } from './restart.ts'
import { screenList } from './screens.ts'
import { readState } from './state.ts'

const admin = person.use(async ({ ctx, next }) => {
  allow(await site.manageSettings(ctx))
  return next()
})

/** Whoever finds a browser logged in cannot change what the program does. */
async function demandPassword(ctx: PersonContext, password: string): Promise<void> {
  limit(`addons|${ctx.user.id}`, 20, 60)
  await checkCurrentPassword(ctx, password, 'password')
}

/** What to tell, and whether the program starts again for it: plugins are code, themes are not. */
const told = (message: string, kind: 'plugin' | 'theme') => ({ message, restarts: kind === 'plugin' && isInside })

export const addonsRouter = router({
  /** Asked with the first question of every page, also by visitors. */
  screens: always.query(() => screenList()),
  /** Changes when the program has started again. */
  boot: admin.query(() => boot),

  list: admin.query(async ({ ctx }) => ({ on: config.addons, unreadable: readState() === null, addons: await addonList(ctx), boot })),
  /** What a person should know before they turn a plugin off or remove it. */
  consequences: admin.input(z.object({ id: addonId })).query(async ({ ctx, input }) => ({ activities: await activitiesOf(ctx, input.id), backup: await lastBackup() })),

  install: admin.input(installForm).mutation(async ({ ctx, input }) => {
    await demandPassword(ctx, input.password)
    const zip = await opened(ctx, input.file as string, { only: ['zip'], maxKb: 5120, field: 'file' })
    const { name, kind, version, before } = await install(ctx, onDisk(zip.path))
    if (before !== null) return told(`${name} is now version ${version}.`, kind)
    return told(kind === 'theme' ? `${name} is installed. Choose "Use this theme" to give the site its look.` : `${name} is installed and on.`, kind)
  }),

  change: admin.input(changeForm.extend({ id: addonId, to: z.enum(changes) })).mutation(async ({ ctx, input: { id, to, data, confirm, password } }) => {
    const { name, kind } = found((await addonList(ctx)).find((addon) => addon.id === id))
    if (to === 'remove' && data && confirm !== id) fieldErrors({ confirm: `Type ${id} here to delete the data. Nothing was changed.` })
    await demandPassword(ctx, password)

    if (to === 'remove') {
      await remove(ctx, id, data && kind === 'plugin')
      return told(`${name} is removed.`, kind)
    }
    await (to === 'on' ? turnOn : turnOff)(ctx, id)
    if (kind === 'plugin') return told(`${name} is ${to}.`, kind)
    return told(to === 'on' ? `The site now uses ${name}.` : 'The site has the look of Noodle again.', kind)
  }),
})

/** When the newest backup of the whole site was made. One from the future was made while the clock was wrong, and does not count. */
async function lastBackup(): Promise<string | null> {
  const folder = config.backupFolder
  if (!folder) return null
  const names = (await readdir(folder).catch(() => [])).filter((name) => /^noodle-\d{4}-\d\d-\d\d-\d{6}\.zip$/.test(name))
  const made = await Promise.all(names.map(async (name) => (await stat(path.join(folder, name))).mtimeMs))
  const past = made.filter((moment) => moment <= Date.now() + 3600_000)
  return past.length > 0 ? new Date(Math.max(...past)).toISOString() : null
}
