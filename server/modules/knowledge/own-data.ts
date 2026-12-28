import type { Context } from '../../core/context.ts'
import { oneOf } from '../../core/standing.ts'

/** What one person wrote in glossaries and wikis, for the copy of their own data. Their files lie beside it. */
export async function ownData({ db }: Context, userId: number): Promise<Record<string, unknown>> {
  const [entries, edits, onEntries, onPages] = await Promise.all([
    db
      .selectFrom('glossary_entries')
      .innerJoin('activities', 'activities.id', 'activity_id')
      .select(['glossary_entries.id', 'activities.title', 'concept', 'definition', 'glossary_entries.created_at'])
      .where('user_id', '=', userId)
      .where('glossary_entries.deleted_at', 'is', null)
      .orderBy('glossary_entries.id')
      .execute(),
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
  const aliases = await db
    .selectFrom('glossary_aliases')
    .select(['glossary_entry_id', 'name'])
    .where('glossary_entry_id', '=', oneOf(entries.map((entry) => entry.id)))
    .orderBy('id')
    .execute()
  const keywordsOf = Map.groupBy(aliases, (alias) => alias.glossary_entry_id)
  return {
    glossary_entries: entries.map(({ id, title, ...entry }) => ({ glossary: title, ...entry, keywords: (keywordsOf.get(id) ?? []).map((alias) => alias.name) })),
    glossary_comments: onEntries,
    wiki_edits: edits,
    wiki_comments: onPages,
  }
}
