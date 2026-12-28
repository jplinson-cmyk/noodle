import { renderMarkdown } from '../../../shared/markdown.ts'
import type { PersonContext } from '../../core/context.ts'

const signs: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&amp;': '&' }

/** The first words of a text, without its formatting. */
export function words(text: string | null, most: number): string {
  const plain = renderMarkdown(text?.slice(0, 5000))
    .replace(/<\/?(strong|em|a|code|del|s)\b[^>]*>/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(lt|gt|quot|amp);/g, (sign) => signs[sign] ?? sign)
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > most ? `${plain.slice(0, most).trimEnd()}...` : plain
}

/** Inside a transaction: two changes of one person at the same moment go one after the other. */
export async function lockPerson(ctx: PersonContext): Promise<void> {
  await ctx.db.selectFrom('users').select('id').where('id', '=', ctx.user.id).forUpdate().execute()
}
