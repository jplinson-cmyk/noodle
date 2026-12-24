import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import type { FastifyReply } from 'fastify'
import { endingOf } from '../../shared/files.ts'
import { afterCommit, afterRollback, type Context, type PersonContext } from './context.ts'
import { missing } from './errors.ts'
import { onDisk, opened, sendFile } from './files.ts'
import { type Settings, settings } from './settings.ts'

/**
 * The site's own pictures. The log in page shows them, so they are open to everyone at /site-images/{key}, unlike
 * everything in the table files. The setting holds the path in the storage.
 */
const kinds = { logo: ['png', 'jpg', 'jpeg'], logo_compact: ['png', 'jpg', 'jpeg'], favicon: ['png', 'ico'], login_background: ['png', 'jpg', 'jpeg'] } as const
export type SiteImage = keyof typeof kinds
const types: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', ico: 'image/x-icon' }

const erase = (path: string) => rm(onDisk(path), { force: true })

async function replace(ctx: Context, key: SiteImage, path: string | null): Promise<void> {
  const old = await settings.get(ctx, key)
  await settings.change(ctx, { [key]: path } as Partial<Settings>)
  if (old) await afterCommit(ctx, () => erase(old))
}

export const siteImages = {
  /** Callers ask for the right first. */
  async store(ctx: PersonContext, key: SiteImage, upload: string): Promise<void> {
    const file = await opened(ctx, upload, { only: kinds[key], maxKb: 1024, field: key })
    const path = `site/${randomBytes(20).toString('hex')}.${endingOf(file.name)}`
    await mkdir(onDisk('site'), { recursive: true })
    afterRollback(ctx, () => erase(path))
    await copyFile(onDisk(file.path), onDisk(path), constants.COPYFILE_FICLONE)
    await afterCommit(ctx, () => erase(file.path))
    await replace(ctx, key, path)
  },

  remove: (ctx: Context, key: SiteImage): Promise<void> => replace(ctx, key, null),

  /** Null when the site has no such picture. The address changes with the picture, so browsers can keep it. */
  async url(ctx: Context, key: SiteImage): Promise<string | null> {
    const path = await settings.get(ctx, key)
    return path && `/site-images/${key}?v=${createHash('sha256').update(path).digest('hex').slice(0, 8)}`
  },

  async send(ctx: Context, key: string, reply: FastifyReply): Promise<FastifyReply> {
    const path = Object.hasOwn(kinds, key) ? await settings.get(ctx, key as SiteImage) : null
    if (!path) return missing()
    const ending = endingOf(path)
    return sendFile(reply, { path, name: `${key}.${ending}`, mime: types[ending] ?? 'application/octet-stream' }, { inline: true, cache: 'public, max-age=604800' })
  },
}
