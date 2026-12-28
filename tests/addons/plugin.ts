import path from 'node:path'
import pg from 'pg'
import { afterAll, beforeAll, vi } from 'vitest'
import { root } from '../../server/config.ts'
import type { Module } from '../../server/core/module.ts'
import { migrate } from '../../server/db/migrate.ts'
import { careful } from '../../server/modules/addons/load.ts'
import { addPlugins } from '../../server/modules/index.ts'
import { makeKit } from '../kit/index.ts'
import { dropTables } from './samples.ts'

/** The program with this plugin of extras/plugins turned on, for all tests of one file. Call it once, at the top. */
export function withPlugin(module: Module): void {
  const id = module.name
  addPlugins([careful(id, module)])
  beforeAll(async () => {
    const { db } = await makeKit()
    // What a run that broke off has left.
    await dropTables(db, `${id}_`)
    await migrate(db, { plugin: id, folder: path.join(root, 'extras/plugins', id, 'migrations') })
  })
  afterAll(async () => dropTables((await makeKit()).db, `${id}_`))
}

/** How many questions the database gets, to see that there is none for every row. */
export async function queriesOf(work: () => Promise<unknown>): Promise<number> {
  const query = vi.spyOn(pg.Client.prototype, 'query')
  try {
    await work()
    return query.mock.calls.length
  } finally {
    query.mockRestore()
  }
}
