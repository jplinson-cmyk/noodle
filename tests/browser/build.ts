// The screens for the tests in the browser. tests/browser/kit.ts runs it when something is newer than the last build.
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { build, type Plugin } from 'vite'

const root = path.join(import.meta.dirname, '../..')
const standIn = '\0missing:'

/**
 * A page that is not written yet gets a stand-in that fails when it is opened, so one missing file does not keep everybody
 * else from testing. "npm run build" has none of this and says what is missing.
 */
const missingPages: Plugin = {
  name: 'missing-pages',
  enforce: 'pre',
  resolveId(id, importer) {
    if (!importer || !id.startsWith('.') || !/\.tsx?$/.test(id)) return null
    const file = path.resolve(path.dirname(importer), id)
    return existsSync(file) ? null : `${standIn}${path.relative(root, file).replaceAll('\\', '/')}.js`
  },
  load(id) {
    if (!id.startsWith(standIn)) return null
    const text = JSON.stringify(`${id.slice(standIn.length, -3)} is not written yet.`)
    console.warn(text)
    return `export default function Missing() { throw new Error(${text}) }`
  },
}

await build({
  root,
  configFile: path.join(root, 'vite.config.ts'),
  logLevel: 'error',
  plugins: [missingPages],
  // Files of the build before stay, because another run may be showing them.
  build: { emptyOutDir: false, rolldownOptions: { shimMissingExports: true } },
})

const assets = path.join(root, 'dist/assets')
for (const name of readdirSync(assets)) {
  const file = path.join(assets, name)
  if (statSync(file).mtimeMs < Date.now() - 3_600_000) rmSync(file, { force: true })
}
