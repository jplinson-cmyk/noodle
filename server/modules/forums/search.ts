import type { ExpressionBuilder } from 'kysely'
import { renderMarkdown } from '../../../shared/markdown.ts'
import type { Context } from '../../core/context.ts'
import { contains } from '../../core/text.ts'
import type { DB } from '../../db/types.ts'
import { personOf } from './board.ts'
import { headingOf, listed, type Place, readable } from './forum.ts'

// shortcut: shows the newest 50 matches, add pages when a forum has so many posts that people miss older ones.
const most = 50

export const termsOf = (words: string): string[] => words.trim().slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 5)

/** Posts that hold every word, the newest first. */
export async function searchForum(ctx: Context, place: Place, words: string) {
  const terms = termsOf(words)
  if (terms.length === 0) return []

  let query = ctx.db
    .selectFrom('posts')
    .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
    .innerJoin('users', 'users.id', 'posts.user_id')
    .select(['posts.id', 'posts.discussion_id', 'posts.parent_id', 'posts.subject', 'posts.body', 'posts.created_at', 'discussions.title', 'users.name', 'users.avatar_file_id'])
    .where('posts.deleted_at', 'is', null)
    .where(await listed(ctx, place))
    .where(await readable(ctx, place))
    .orderBy('posts.id', 'desc')
    .limit(most)
  for (const term of terms) {
    query = query.where((eb) => {
      const has = (column: 'posts.body' | 'posts.subject' | 'discussions.title') =>
        contains<'posts' | 'discussions'>(column, term)(eb as ExpressionBuilder<DB, 'posts' | 'discussions'>)
      return eb.or([has('posts.body'), has('posts.subject'), eb.and([eb('posts.parent_id', 'is', null), has('discussions.title')])])
    })
  }

  return (await query.execute()).map((post) => ({
    id: post.id,
    discussion_id: post.discussion_id,
    heading: headingOf(post, post.title),
    author: personOf(post.name, post.avatar_file_id),
    created_at: post.created_at,
    excerpt: excerptOf(post.body, terms),
  }))
}

const signs: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' }
const around = 140

/** The text around the first word, cut at the words that were found: every second piece is a match. */
export function excerptOf(body: string, terms: string[]): string[] {
  const text = renderMarkdown(body)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:amp|lt|gt|quot);/g, (sign) => signs[sign] ?? sign)
    .replace(/\s+/g, ' ')
    .trim()
  const words = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const first = text.search(new RegExp(words[0] ?? '', 'iu'))
  const from = Math.max(0, first - around)
  const to = first < 0 ? 2 * around : first + (terms[0]?.length ?? 0) + around
  const part = (from > 0 ? '...' : '') + text.slice(from, to).trim() + (to < text.length ? '...' : '')
  return part.split(new RegExp(`(${words.join('|')})`, 'iu'))
}
