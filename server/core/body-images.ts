import { pictures } from '../../shared/files.ts'
import type { Kind } from './audit.ts'
import type { Context, PersonContext } from './context.ts'
import { files } from './files.ts'

/** Pictures inside Markdown text. Each is a file of the thing that holds the text, collection "content". */
type Owner = [type: Extract<Kind, 'activity' | 'book_chapter'>, id: number]

const written = (id: number) => new RegExp(`${files.url({ id })}(?!\\d)`, 'g')

export const bodyImages = {
  /** The text with the new picture at its end. */
  async append(ctx: PersonContext, to: Owner, body: string, { upload, alt = '', field }: { upload: string; alt?: string | null; field?: string }): Promise<string> {
    const file = await files.store(ctx, { to, collection: 'content', upload, only: pictures, ...(field && { field }) })
    const words = (alt ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[\\[\]]/g, '\\$&')
    return `${body}\n\n![${words}](${files.url(file)})`.trim()
  },

  /** A picture taken out of the text must not stay open at its old address. */
  async prune(ctx: Context, [type, id]: Owner, body: string): Promise<void> {
    const all = await files.of(ctx, type, id, 'content')
    await files.remove(ctx, ...all.filter((file) => !written(file.id).test(body)))
  },

  /** Copies the pictures to another record and gives the text that points at the copies. */
  async copy(ctx: Context, [type, id]: Owner, to: Owner, body: string): Promise<string> {
    const urls = new Map<string, string>()
    for (const file of await files.of(ctx, type, id, 'content')) urls.set(files.url(file), files.url(await files.copy(ctx, file, to)))
    // All at once: a new address could be the old one of the next picture.
    return body.replace(/\/files\/\d+/g, (url) => urls.get(url) ?? url)
  },
}
