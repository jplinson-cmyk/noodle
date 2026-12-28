import { modules } from '../../server/core/module.ts'
import { loadPlugins } from '../../server/modules/addons/load.ts'
import { addPlugins } from '../../server/modules/index.ts'

// What server/main.ts does with plugins, without a database: safe-mode.test.ts starts it, because only Node itself can load a plugin.
// It says which plugins it has, once for each time that it starts.
addPlugins(await loadPlugins({ destroy: async () => {} } as never))
const own = modules().filter((module) => ['sample', 'other'].some((start) => module.name.startsWith(start)))
console.log(`ready: ${own.map((module) => module.name).join(' ')}`)
setInterval(() => {}, 1000)
