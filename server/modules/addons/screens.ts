import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import type { FastifyInstance } from 'fastify'
import { missing } from '../../core/errors.ts'

/** The screens of the plugins that are in use: address => file. They are no secret, just as those of the program. */
const files = new Map<string, Buffer>()

/** The name changes with the content, so a browser can keep it for ever. */
export async function addScreens(id: string, folder: string): Promise<void> {
  const file = await readFile(path.join(folder, 'web/screens.js')).catch(() => null)
  if (file) files.set(`/api/addon-screens/${id}/${createHash('sha256').update(file).digest('hex').slice(0, 16)}.js`, gzipSync(file, { level: 9 }))
}

export const screenList = (): { id: string; url: string }[] => [...files.keys()].map((url) => ({ id: url.split('/')[3] as string, url }))

export function screenFiles(app: FastifyInstance): void {
  app.get('/api/addon-screens/*', (request, reply) => {
    const file = files.get(request.url) ?? missing()
    // Every browser that Noodle works in takes gzip.
    return reply.type('text/javascript; charset=utf-8').header('Content-Encoding', 'gzip').header('Cache-Control', 'public, max-age=31536000, immutable').send(file)
  })
}
