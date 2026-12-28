import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from '../../config.ts'
import { inTransaction } from '../../core/context.ts'
import { log } from '../../core/log.ts'
import type { Module } from '../../core/module.ts'
import type { Db } from '../../db/client.ts'
import type { Answer } from '../../rights/index.ts'
import { isTaken, loaded, wrongNames } from './names.ts'
import { BadAddon, isOlder, readManifest } from './package.ts'
import { followChanges, isInside, say, supervise, watchPlugins } from './restart.ts'
import { addScreens } from './screens.ts'
import { folderOf, readState, switchOff } from './state.ts'

export const { version: programVersion } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }

/** The plugins that are on, for main.ts and worker.ts, which ask once before they start. */
export async function loadPlugins(db: Db): Promise<Module[]> {
  if (!isInside) return supervise(db)
  watchPlugins()
  const plugins = await loadAll()
  followChanges()
  return plugins
}

/** A plugin that breaks while it is loaded is switched off, and the others work. */
export async function loadAll(): Promise<Module[]> {
  const plugins: Module[] = []
  for (const [id, plugin] of Object.entries(readState() ?? {})) {
    if (!plugin.on) continue
    try {
      if (!(await fits(id, plugin.version))) continue
      await say(id)
      if (isTaken(id)) throw new BadAddon('Noodle itself uses this name.')
      const module = await importPlugin(id, folderOf(id))
      await addScreens(id, folderOf(id))
      plugins.push(module)
      loaded.add(id)
    } catch (error) {
      switchOff(id, error instanceof Error ? error.message : String(error), error)
    } finally {
      await say(null)
    }
  }
  return plugins
}

/** Whether the files are of the version that was switched on, and Noodle is new enough for them. */
export async function fits(id: string, version: string): Promise<boolean> {
  try {
    const about = readManifest(await readFile(path.join(folderOf(id), 'noodle.json'), 'utf8'))
    return about.version === version && !isOlder(programVersion, about.needs)
  } catch {
    return false
  }
}

/** Runs the code of a plugin for the first time. Throws whatever is wrong with it. */
export async function importPlugin(id: string, folder: string): Promise<Module> {
  const file = path.join(folder, 'server/module.ts')
  if (!existsSync(file)) throw new BadAddon('It was made for an older Noodle. Install its newest version.')
  shareProgram(folder)
  const { default: module } = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as { default?: Module }
  if (typeof module?.name !== 'string') throw new BadAddon('Its file server/module.ts has no module.')
  const wrong = wrongNames(id, module)
  if (wrong.length > 0) throw new BadAddon(`Wrong or missing: ${wrong.join(', ')}`)
  return careful(id, module)
}

/** The parts of a plugin that others wait for, or that could take something of the program. */
export function careful(id: string, { http, menus, on, ...module }: Module): Module {
  const failed = (error: unknown) => log.error('A plugin failed.', { error, id })
  type Ask = (...args: never[]) => Answer | Promise<Answer>
  const asked =
    (can: Ask): Ask =>
    async (...args) => {
      try {
        return await can(...args)
      } catch (error) {
        failed(error)
        return 'no'
      }
    }
  // A menu that breaks would take away the page where the plugin can be turned off.
  const guarded = <Item extends { can?: Ask }>(items: Item[] = []): Item[] => items.map((item) => (item.can ? { ...item, can: asked(item.can) } : item))
  const loggedIn = on?.['person.loggedIn']
  return {
    ...module,
    // Its own addresses can only be under its own name.
    ...(http && { http: (app) => void app.register(async (own) => http(own), { prefix: `/addons/${id}` }) }),
    menus: { ...menus, admin: guarded(menus?.admin), course: guarded(menus?.course), courseReports: guarded(menus?.courseReports) },
    // Nor may it keep anybody out.
    on: { ...on, ...(loggedIn && { 'person.loggedIn': (ctx, event) => inTransaction(ctx, (ctx) => loggedIn(ctx, event)).catch(failed) }) },
  }
}

const folders = new Set<string>()
const ofProgram = /^(?:\.\.\/)+((?:server\/core|server\/rights|shared)\/[\w/-]+\.ts)$/

/**
 * The source of a plugin stands in extras/plugins/{id} and imports '../../../../server/core/errors.ts'. Installed it stands somewhere else, so
 * such an import is sent to the program here. A plugin gets server/core, server/rights, shared, and the packages of the program; nothing else.
 */
function shareProgram(folder: string): void {
  const own = `${pathToFileURL(folder).href}/`
  if (folders.size === 0) {
    registerHooks({
      resolve(wanted, context, next) {
        const from = context.parentURL ?? ''
        const inside = [...folders].find((one) => from.startsWith(one))
        if (!inside) return next(wanted, context)
        if (!wanted.startsWith('.')) return next(wanted, { ...context, parentURL: import.meta.url })
        if (new URL(wanted, from).href.startsWith(inside)) return next(wanted, context)
        const file = ofProgram.exec(wanted)?.[1]
        if (!file) throw new Error(`It may not import ${wanted}.`)
        return next(pathToFileURL(path.join(root, file)).href, context)
      },
    })
  }
  folders.add(own)
}
