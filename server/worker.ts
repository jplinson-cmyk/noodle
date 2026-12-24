import { config } from './config.ts'
import { startWorker } from './core/jobs.ts'
import { log } from './core/log.ts'
import { connect } from './db/client.ts'
import { migrate } from './db/migrate.ts'
import { loadPlugins } from './modules/addons/load.ts'
import { addPlugins } from './modules/index.ts'

/** The slow and the planned work: emails, backups, reminders. One question to the database may take longer than on a page. */
const db = connect({ seconds: 600 })
await migrate(db)
if (config.addons) addPlugins(await loadPlugins(db))
const worker = await startWorker(db)
log.info('The worker is ready.')

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) process.exit(1)
    stopping = true
    await worker.stop()
    await db.destroy()
    process.exit(0)
  })
}
