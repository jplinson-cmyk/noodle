/**
 * Checks and packs every plugin and theme in extras/. Run it after every change there: node dev/addons.ts
 *
 * It builds the screens of the plugins, writes the zips for the release and their SHA256SUMS.txt to release/, and the sums of the plugins to
 * server/modules/addons/official.json. A site accepts no other plugin. Old versions stay in that list, and a version that is in it never gets
 * another sum: raise the number in noodle.json after a change. For a version nobody ever got, take its line out of the list first.
 * With --check the list is not written, and it is wrong when it is not up to date. The release uses that.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { appendFile, cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { zipSync } from 'fflate'
import { build, type Plugin } from 'vite'
import { root } from '../server/config.ts'
import { programVersion } from '../server/modules/addons/load.ts'
import { isTaken } from '../server/modules/addons/names.ts'
import { BadAddon, isOlder, official, openPackage, type Package, sumOf } from '../server/modules/addons/package.ts'
import { checkTheme } from '../server/modules/addons/theme.ts'
import { tryOut } from '../server/modules/addons/try-out.ts'
// So that isTaken() knows the names in use.
import '../server/modules/index.ts'

const inProgram = (file: string) => path.relative(root, file).replaceAll('\\', '/')

/** The names that web/app/for-plugins.ts shares. That file is for browsers, so it is read and not run. */
const shared = [...(readFileSync(path.join(root, 'web/app/for-plugins.ts'), 'utf8').split('export const shared')[1] ?? '').matchAll(/^ {2}'?([\w@/.-]+)'?(?::.*)?,$/gm)].map(
  (found) => found[1],
)

/** What belongs to the program is not packed, but taken from it: one React, one kit. */
const fromProgram = (own: string): Plugin => ({
  name: 'from-program',
  enforce: 'pre',
  resolveId(wanted, from) {
    if (!from) return
    const isFile = wanted.startsWith('.')
    const file = path.resolve(path.dirname(from), wanted)
    if (isFile && !path.relative(own, file).startsWith('..')) return
    const name = isFile ? inProgram(file) : wanted
    if (!shared.includes(name)) throw new BadAddon(`${inProgram(from)} may not import ${name}. What the screens of a plugin may use stands in web/app/for-plugins.ts.`)
    return { id: name, external: true }
  },
})

/** Builds the screens of a plugin into one file: a function that takes the parts of the program from the global noodle, so no other file is asked for. */
export async function buildScreens(folder: string, to: string): Promise<void> {
  const input = path.join(folder, 'web/index.tsx')
  if (!existsSync(input)) return
  await build({
    root: folder,
    configFile: false,
    logLevel: 'error',
    publicDir: false,
    plugins: [fromProgram(folder)],
    oxc: { jsx: { runtime: 'automatic', development: false } },
    build: {
      outDir: path.join(to, 'web'),
      emptyOutDir: false,
      minify: true,
      lib: { entry: input, name: 'plugin', formats: ['iife'], fileName: () => 'screens.js' },
      rolldownOptions: {
        output: { exports: 'default', codeSplitting: false, globals: (name) => `noodle[${JSON.stringify(name)}]` },
      },
    },
  })
  // The browser loads it with import().
  await appendFile(path.join(to, 'web/screens.js'), 'export default plugin\n')
}

/** The files as a site gets them: the server as it is, and the screens built. */
const packed = ['noodle.json', 'README.md', 'LICENSE.txt', 'server', 'shared', 'migrations']
const right = /^(noodle\.json|README\.md|LICENSE\.txt|(server|shared)\/([a-z0-9-]+\/)*[a-z0-9-]+\.ts|migrations\/\d{4}_[a-z0-9_]+\.sql|web\/screens\.js)$/

export async function assemble(source: string, to: string): Promise<void> {
  await mkdir(to, { recursive: true })
  for (const name of packed) if (existsSync(path.join(source, name))) await cp(path.join(source, name), path.join(to, name), { recursive: true })
  await buildScreens(source, to)
}

/** Everything a site asks of a package, and what the project asks of its own. */
async function check(addon: Package, folder: string): Promise<void> {
  const { manifest, files } = addon
  const { id, kind, needs } = manifest
  const demand = (fine: boolean, problem: string) => {
    if (!fine) throw new BadAddon(problem)
  }
  const extra = [...files.keys()].filter((name) => !right.test(name))
  // Windows line ends would give another sum on every other computer.
  const windows = [...files].filter(([, content]) => content.includes('\r')).map(([name]) => name)
  demand(files.has('README.md') && files.has('LICENSE.txt'), 'README.md or LICENSE.txt is missing.')
  demand(!isOlder(programVersion, needs), 'It needs a newer Noodle than this one.')
  demand(extra.length === 0, `These files do not belong in it: ${extra.join(', ')}`)
  demand(windows.length === 0, `These files have Windows line ends: ${windows.join(', ')}`)
  if (kind === 'theme') return void checkTheme(manifest.theme)
  demand(!isTaken(id), 'Noodle uses its id already.')
  await tryOut(id, folder)
}

/** Always the same bytes for the same files. */
export const zipOf = ({ manifest, files }: Package) =>
  zipSync(Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, content]) => [`${manifest.id}/${name}`, content])), { level: 9, mtime: '1980-01-01' })

async function main(isCheck: boolean): Promise<void> {
  const release = path.join(root, 'release')
  const work = path.join(release, 'work')
  await rm(release, { recursive: true, force: true, maxRetries: 5 })
  const before = await readFile(official.file, 'utf8')
  const sums = JSON.parse(before) as Record<string, Record<string, string>>
  const wrong: string[] = []
  const zips: string[] = []

  for (const kind of ['plugin', 'theme'] as const) {
    const home = path.join(root, `extras/${kind}s`)
    for (const { name: id } of (await readdir(home, { withFileTypes: true })).filter((one) => one.isDirectory())) {
      try {
        const folder = path.join(work, id)
        if (existsSync(folder)) throw new BadAddon('Another one has the same id.')
        await assemble(path.join(home, id), folder)
        const addon = await openPackage(folder)
        const { version } = addon.manifest
        if (addon.manifest.kind !== kind) throw new BadAddon('It is in the wrong folder of extras/.')
        await check(addon, folder)
        if (kind === 'plugin') {
          const known = sums[id]?.[version]
          if (known && known !== sumOf(addon)) throw new BadAddon(`Version ${version} is in the list with another sum. Raise the version in noodle.json.`)
          sums[id] = { ...sums[id], [version]: sumOf(addon) }
        }
        const file = `${kind}-${id}-${version}.zip`
        await writeFile(path.join(release, file), zipOf(addon))
        // What a site is going to do with it.
        if (sumOf(await openPackage(path.join(release, file))) !== sumOf(addon)) throw new BadAddon('Its zip is not the same as its files.')
        zips.push(file)
      } catch (error) {
        if (!(error instanceof Error)) throw error
        wrong.push(`extras/${kind}s/${id}: ${error.message}`)
      }
    }
  }
  await rm(work, { recursive: true, force: true, maxRetries: 5 })

  const list = `${JSON.stringify(Object.fromEntries(Object.entries(sums).sort()), null, 2)}\n`
  if (isCheck && list !== before) wrong.push(`${inProgram(official.file)} is not up to date. Run node dev/addons.ts and save the change in git.`)
  if (wrong.length > 0) {
    console.error(wrong.join('\n'))
    process.exitCode = 1
    return
  }
  if (!isCheck) await writeFile(official.file, list)
  const lines = await Promise.all(
    zips.map(
      async (file) =>
        `${createHash('sha256')
          .update(await readFile(path.join(release, file)))
          .digest('hex')}  ${file}\n`,
    ),
  )
  await writeFile(path.join(release, 'SHA256SUMS.txt'), lines.join(''))
  console.log(`${zips.length} plugins and themes are right. Their zips are in release/.`)
}

if (import.meta.main) await main(process.argv.includes('--check'))
