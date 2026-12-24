import type { Module } from '../../core/module.ts'
import type { Db } from '../../db/client.ts'

/** The server side of every plugin that is installed and on. main.ts and worker.ts ask for it once, before they start. */
export async function loadPlugins(_db: Db): Promise<Module[]> {
  return []
}
