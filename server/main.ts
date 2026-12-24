import { buildApp } from './app.ts'
import { config } from './config.ts'
import { log } from './core/log.ts'
import { connect } from './db/client.ts'
import { migrate } from './db/migrate.ts'
import { loadPlugins } from './modules/addons/load.ts'
import { addPlugins } from './modules/index.ts'

/** The web program: the API, files and the built screens. */
const db = connect()
await migrate(db)
if (config.addons) addPlugins(await loadPlugins(db))
const app = await buildApp(db)
await app.listen({ host: config.host, port: config.port })
log.info('Noodle is ready.', { address: config.url.origin, port: config.port })

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) process.exit(1)
    stopping = true
    // Finishes what is on its way first.
    await app.close()
    await db.destroy()
    process.exit(0)
  })
}
