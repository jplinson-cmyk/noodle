import path from 'node:path'

// shortcut: only while the modules are being written side by side, so that one which does not load does not stop the tests of all others.
// When they are done: delete this file, tests/browser/unfinished.ts and the two places that use them (vitest.config.ts, tests/browser/kit.ts).

const server = path.join(import.meta.dirname, '../../server').replaceAll('\\', '/')
const mark = '\0unfinished:'

/** The name of the module when server/modules/index.ts asks for one. */
export const moduleIn = (id: string, importer: string | undefined): string | undefined =>
  importer?.replaceAll('\\', '/').endsWith('/server/modules/index.ts') ? /^\.\/(\w+)\/module\.ts$/.exec(id)?.[1] : undefined

/** Takes the place of module.ts: gives the module, or an empty one when it cannot be loaded. */
export const standIn = (name: string, address = (file: string) => file) => `
let found
try {
  found = (await import(${JSON.stringify(address(`${server}/modules/${name}/module.ts`))})).${name}
  if (!found) throw new Error('module.ts has no export "${name}".')
} catch (error) {
  console.warn('LEFT OUT: server/modules/${name} cannot be loaded. ' + String(error?.message ?? error).split('\\n')[0])
  const { router } = await import(${JSON.stringify(address(`${server}/core/trpc.ts`))})
  found = { name: '${name}', router: router({}) }
}
export const ${name} = found
`

export const unfinishedModules = {
  name: 'unfinished-modules',
  enforce: 'pre' as const,
  resolveId(id: string, importer: string | undefined) {
    const name = moduleIn(id, importer)
    return name ? mark + name : null
  },
  load: (id: string) => (id.startsWith(mark) ? standIn(id.slice(mark.length)) : null),
}
