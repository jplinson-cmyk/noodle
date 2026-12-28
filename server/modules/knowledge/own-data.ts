import type { Context } from '../../core/context.ts'

/** What one person wrote in glossaries and wikis, for the copy of their own data. Their files lie beside it. */
export async function ownData({ db }: Context, userId: number): Promise<Record<string, unknown>> {
  const [entries, edits, onEntries, onPages] = await Promise.all([
    db.selectFrom('glossary_entries').select(['created_at', 'concept', 'definition']).where('user_id', '=', userId).where('deleted_at', 'is', null).orderBy('id').execute(),
    db
      .selectFrom('wiki_versions')
      .innerJoin('wiki_pages', 'wiki_pages.id', 'wiki_page_id')
      .select(['wiki_versions.created_at', 'title', 'body'])
      .where('wiki_versions.user_id', '=', userId)
      .orderBy('wiki_versions.id')
      .execute(),
    db.selectFrom('glossary_comments').select(['created_at', 'body']).where('user_id', '=', userId).orderBy('id').execute(),
    db.selectFrom('wiki_comments').select(['created_at', 'body']).where('user_id', '=', userId).orderBy('id').execute(),
  ])
  return { glossary_entries: entries, glossary_comments: onEntries, wiki_edits: edits, wiki_comments: onPages }
}
