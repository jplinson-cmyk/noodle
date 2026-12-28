import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { root } from '../../config.ts'
import { type Module, modules } from '../../core/module.ts'

/** The plugins that are in use now. load.ts fills it. */
export const loaded = new Set<string>()

/** Everything a plugin brings starts with its id, so it never mixes its things up with those of the program or of another plugin. */
const isOwn = (id: string, name: string): boolean => name.length <= 40 && new RegExp(`^${id}(_[a-z_]+)?$`).test(name)

/** Whether a row or a table belongs to this plugin. */
export const belongsTo = (id: string, name: string): boolean => name === id || name.startsWith(`${id}_`)

export const tablesOf = (module: Module): string[] => Object.keys({ ...module.contentTables, ...module.peopleTables })

/** What is wrong with a plugin: names that are not its own, and parts it may not have. Empty when all is well. */
export function wrongNames(id: string, module: Module): string[] {
  const { menus = {} } = module
  const pages = [...(menus.person ?? []), ...(menus.admin ?? []), ...(menus.course ?? []), ...(menus.courseReports ?? [])].map((item) => item.url)
  const names = [...[...(module.activityTypes ?? []), ...(module.blocks ?? []), ...(module.resets ?? [])].map((one) => one.key), ...tablesOf(module)]
  const wrong = [
    ...(module.name === id ? [] : [`name ${module.name}`]),
    ...names.filter((name) => !isOwn(id, name)),
    ...(module.notices ?? []).map((notice) => notice.key).filter((key) => !key.startsWith(`${id}.`)),
    ...(module.jobs ?? []).map((job) => job.name).filter((name) => !name.startsWith(`${id}-`)),
    ...pages.filter((url) => !url.startsWith(`/addons/${id}/`)),
    // Every page of the site waits for these two, also the one where a plugin is switched off.
    ...(['start', 'nextStep'] as const).filter((part) => module[part]),
  ]
  return [...new Set(wrong)]
}

/** New tables with another name, and tables that the plugin speaks of and did not make. */
export const wrongTables = (id: string, wanted: string[], before: string[], after: string[]): string[] => [
  ...after.filter((name) => !before.includes(name) && !isOwn(id, name)),
  ...wanted.filter((name) => !after.includes(name)),
]

/** The tables of the program itself, read from its own migrations. */
function tablesOfProgram(): string[] {
  const folder = path.join(root, 'server/db/migrations')
  return readdirSync(folder).flatMap((file) =>
    [...readFileSync(path.join(folder, file), 'utf8').matchAll(/create table (?:if not exists )?(?:public\.)?"?(\w+)/gi)].map((found) => found[1] ?? ''),
  )
}

/** Whether the program uses this word already. Removing such a "plugin" with its data would take tables of the program away. */
export function isTaken(id: string): boolean {
  const names = modules()
    .filter((module) => !loaded.has(module.name))
    .flatMap((module) => [module.name, ...[...(module.activityTypes ?? []), ...(module.blocks ?? [])].map((one) => one.key)])
  return [...names, ...tablesOfProgram()].some((name) => belongsTo(id, name))
}
