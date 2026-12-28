import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'
import { importPlugin } from './load.ts'
import { tablesOf } from './names.ts'
import { BadAddon } from './package.ts'

/** Whatever a new plugin does while it is loaded, it does it in a thread of its own: one that stops the program or never ends only ends that thread. */
type Tried = { tables: string[] } | { refused: string }

const longest = 30_000

/** Loads a plugin for the first time. Gives the tables that it speaks of, and throws whatever is wrong with it. */
export async function tryOut(id: string, folder: string): Promise<string[]> {
  const thread = new Worker(new URL(import.meta.url), { workerData: { tryOut: { id, folder } }, stdout: true, stderr: true })
  const late = setTimeout(() => thread.terminate(), longest)
  try {
    const answer = await new Promise<Tried>((resolve, reject) => {
      thread.once('message', resolve)
      thread.once('error', reject)
      thread.once('exit', () => reject(new BadAddon('it stopped before it was loaded')))
    })
    if ('refused' in answer) throw new BadAddon(answer.refused)
    return answer.tables
  } finally {
    clearTimeout(late)
    await thread.terminate()
  }
}

const task = isMainThread ? undefined : (workerData as { tryOut?: { id: string; folder: string } } | null)?.tryOut
if (task && parentPort) {
  const answer = await importPlugin(task.id, task.folder).then(
    (module): Tried => ({ tables: tablesOf(module) }),
    (error): Tried => ({ refused: error instanceof Error ? error.message : String(error) }),
  )
  parentPort.postMessage(answer)
}
