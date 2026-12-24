import './env.ts'
import { rmSync } from 'node:fs'
import { dropDatabases } from './database.ts'
import { runFolder } from './env.ts'

/** Once for each run of the tests, before and after everything. */
export default async function setup() {
  await dropDatabases()
  return () => rmSync(runFolder, { recursive: true, force: true, maxRetries: 3 })
}
