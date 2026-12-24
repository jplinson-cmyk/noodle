import { z } from 'zod'
import { upload } from './files.ts'

/** The settings of the resources: what their forms send, and what their activity types load and save. */

export const pageSettings = z
  .object({
    body: z.string().max(200_000, 'Use at most 200000 characters.'),
    /** A new picture for the end of the text. */
    image: upload.nullable(),
    image_alt: z.string().trim().max(300, 'Use at most 300 characters.'),
    show_title: z.boolean(),
    show_description: z.boolean(),
    show_modified: z.boolean(),
  })
  .refine((page) => page.body.trim() !== '' || page.image !== null, { path: ['body'], error: 'Write some content or add an image.' })
  .refine((page) => page.image === null || page.image_alt !== '', { path: ['image_alt'], error: 'Describe the image for people who cannot see it.' })
export type PageSettings = z.infer<typeof pageSettings>

export const linkDisplays = {
  auto: 'Automatic: open in a new tab',
  embed: 'Embed: inside its page on this site',
  open: 'Open: in the same tab',
  popup: 'New window',
} as const
export type LinkDisplay = keyof typeof linkDisplays

/** An address of a website. Anything else, such as javascript:, would run here or lead nowhere. */
export function isWebAddress(address: string): boolean {
  const url = URL.canParse(address) ? new URL(address) : null
  return url !== null && ['http:', 'https:'].includes(url.protocol) && /^https?:\/\//i.test(address)
}

export const linkSettings = z.object({
  url: z.string().trim().min(1, 'Enter an address.').max(2048, 'Use at most 2048 characters.').refine(isWebAddress, 'Enter an address that starts with http:// or https://.'),
  display: z.enum(Object.keys(linkDisplays) as LinkDisplay[]),
})
export type LinkSettings = z.infer<typeof linkSettings>

/** A video of YouTube can only be shown inside another page under its own address for that. */
export function embedUrl(address: string): string {
  const [, video] = /^https?:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/.exec(address) ?? []
  return video ? `https://www.youtube-nocookie.com/embed/${video}` : address
}
