import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Addon } from '../../../shared/addons.ts'
import { config } from '../../config.ts'
import type { Context } from '../../core/context.ts'
import { settings } from '../../core/settings.ts'
import { fits, programVersion } from './load.ts'
import { isId, isOlder, isPublished, type Manifest, openPackage, readManifest } from './package.ts'
import { type Entry, folderOf, readState } from './state.ts'
import { checkTheme } from './theme.ts'

/** Every plugin and theme on this site, for the page Add-ons and the security checks. */
export async function addonList(ctx: Context): Promise<Addon[]> {
  const state = readState() ?? {}
  const folders = (await readdir(config.addonsFolder).catch(() => [])).filter((name) => isId(name) && existsSync(path.join(folderOf(name), 'noodle.json')))
  const theme = await settings.get(ctx, 'theme')
  return Promise.all([...new Set([...folders, ...Object.keys(state)])].sort().map((id) => describe(id, state[id], theme)))
}

async function describe(id: string, plugin: Entry | undefined, theme: string | null): Promise<Addon> {
  let about: Manifest
  try {
    about = readManifest(await readFile(path.join(folderOf(id), 'noodle.json'), 'utf8'))
  } catch (error) {
    const isGone = !existsSync(folderOf(id))
    const problem = isGone ? 'Its files are gone from the add-ons folder. Install it again, or remove it here.' : (error as Error).message
    return { id, kind: 'plugin', name: id, description: '', author: '', version: plugin?.version ?? '', on: false, problem }
  }
  const { kind, name, description, author, version } = about
  const shown = { id, kind, name, description, author, version }
  if (kind === 'theme') {
    try {
      checkTheme(about.theme)
      return { ...shown, on: theme === id, problem: null }
    } catch (error) {
      return { ...shown, on: false, problem: (error as Error).message }
    }
  }
  const on = plugin?.on === true && (await fits(id, plugin.version))
  return { ...shown, on, problem: plugin ? await problemOf(id, plugin, about) : null }
}

/** What is wrong with a plugin on the list, in words for an administrator. */
async function problemOf(id: string, plugin: Entry, about: Manifest): Promise<string | null> {
  if (plugin.failed) return `It was switched off because of an error: ${plugin.failed}`
  if (!plugin.on) return null
  if (isOlder(programVersion, about.needs)) return `It is not used now, because it needs Noodle ${about.needs}. Update Noodle first.`
  if (about.version !== plugin.version) return 'It is not used now, because its files were replaced by hand. Press Turn on to check them and start it.'
  const isRight = await openPackage(folderOf(id)).then(isPublished, () => false)
  return isRight ? null : 'Its files are not the published ones any more. Install the same version again.'
}

/** For the page Security checks: a sentence about what is wrong, or null. */
export async function pluginProblem(ctx: Context): Promise<string | null> {
  if (readState() === null) return 'The list of plugins could not be read, so all of them are off.'
  const broken = (await addonList(ctx)).filter((addon) => addon.kind === 'plugin' && addon.problem)
  return broken.map((addon) => `${addon.name}: ${addon.problem}`).join(' ') || null
}
