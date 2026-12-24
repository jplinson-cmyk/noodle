// node --import tests/browser/unfinished.ts server/main.ts: what tests/kit/unfinished.ts does, for a program that Node starts itself.
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { moduleIn, standIn } from '../kit/unfinished.ts'

const scheme = 'unfinished:'

registerHooks({
  resolve(id, context, next) {
    const name = moduleIn(id, context.parentURL)
    return name ? { url: scheme + name, shortCircuit: true } : next(id, context)
  },
  load(url, context, next) {
    if (!url.startsWith(scheme)) return next(url, context)
    return { format: 'module', source: standIn(url.slice(scheme.length), (file) => pathToFileURL(file).href), shortCircuit: true }
  },
})
