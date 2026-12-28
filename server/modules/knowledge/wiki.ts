import type { Selectable } from 'kysely'
import { isTitle, linksIn, squish, titleKey } from '../../../shared/knowledge-text.ts'
import { type Activity, findActivity } from '../../core/activities.ts'
import type { Context } from '../../core/context.ts'
import { found, missing } from '../../core/errors.ts'
import { groupMode, groupsIn } from '../../core/groups.ts'
import type { DB } from '../../db/types.ts'
import { findCourse } from '../../rights/facts.ts'
import { type Answer, activity as activityRights, allow, canTeach, isYes, wikiPage as rights } from '../../rights/index.ts'

export type Page = Selectable<DB['wiki_pages']>
/** Which page of which wiki: what stands in the address. */
export type At = { activityId: number; space: string; title: string }
/** One wiki of an activity as somebody opens it. staff: teachers and assistants. page: null while nobody has written it. */
export type Place = { activity: Activity; firstPage: string; mode: string; staff: boolean; space: string; title: string; page: Page | null }

export async function openWiki(ctx: Context, activityId: number) {
  const activity = await findActivity(ctx, activityId)
  if (activity.type !== 'wiki') missing()
  allow(await activityRights.view(ctx, activity))
  const { mode, first_page } = found(await ctx.db.selectFrom('wikis').select(['mode', 'first_page']).where('activity_id', '=', activityId).executeTakeFirst())
  return { activity, mode, firstPage: first_page, staff: await activityRights.marksIn(ctx, activityId) }
}

const pagesIn = (ctx: Context, { activity, space }: Pick<Place, 'activity' | 'space'>) =>
  ctx.db.selectFrom('wiki_pages').where('wiki_pages.activity_id', '=', activity.id).where('wiki_pages.space', '=', space)

/** The pages of this wiki that were not removed, with their newest text. */
export const writtenPages = (ctx: Context, place: Pick<Place, 'activity' | 'space'>) =>
  pagesIn(ctx, place)
    .where('wiki_pages.deleted_at', 'is', null)
    .innerJoinLateral(
      (eb) =>
        eb
          .selectFrom('wiki_versions')
          .innerJoin('users', 'users.id', 'wiki_versions.user_id')
          .select(['number', 'body', 'wiki_versions.created_at as written_at', 'users.name as writer'])
          .whereRef('wiki_page_id', '=', 'wiki_pages.id')
          .orderBy('number', 'desc')
          .limit(1)
          .as('current'),
      (join) => join.onTrue(),
    )

export const removedPages = (ctx: Context, place: Pick<Place, 'activity' | 'space'>) => pagesIn(ctx, place).where('wiki_pages.deleted_at', 'is not', null)

/** 404 for a wiki of somebody else and for a name that no page can have. change: nobody else changes this page until the transaction ends. */
export async function openPlace(ctx: Context, { activityId, space, title }: At, change = false): Promise<Place> {
  const wiki = await openWiki(ctx, activityId)
  const name = squish(title)
  if (!(await rights.readableSpaces(ctx, wiki.activity)).has(space) || !isTitle(name)) missing()
  const place = { ...wiki, space }
  const page = await pagesIn(ctx, place)
    .selectAll('wiki_pages')
    .where('title_key', '=', titleKey(name))
    .where('deleted_at', 'is', null)
    .$if(change, (query) => query.forUpdate())
    .executeTakeFirst()
  return { ...place, title: page?.title ?? name, page: page ?? null }
}

export type Written = Place & { page: Page }

/** The same for a page that has been written, and this person may do what `ask` asks. */
export async function openPage(ctx: Context, at: At, ask: (ctx: Context, page: Page) => Promise<Answer> = rights.view, change = false): Promise<Written> {
  const place = await openPlace(ctx, at, change)
  const page = found(place.page)
  allow(await ask(ctx, page))
  return { ...place, page }
}

/** For staff: everything in this wiki, not one page. */
export async function openToStaff(ctx: Context, activityId: number, space: string): Promise<Pick<Place, 'activity' | 'space'>> {
  const { activity } = await openWiki(ctx, activityId)
  allow(await rights.moderate(ctx, { activity_id: activityId, space, deleted_at: null }))
  return { activity, space }
}

export const canWrite = async (ctx: Context, { activity, space, page }: Place): Promise<boolean> =>
  isYes(await (page ? rights.update(ctx, page) : rights.create(ctx, activity, space)))

/** The pages this text links to that nobody has written yet, by their title key. */
export async function unwrittenIn(ctx: Context, place: Pick<Place, 'activity' | 'space'>, body: string): Promise<string[]> {
  const keys = [...linksIn(body).keys()]
  if (keys.length === 0) return []
  const written = await pagesIn(ctx, place).select('title_key').where('deleted_at', 'is', null).where('title_key', 'in', keys).execute()
  const known = new Set(written.map((page) => page.title_key))
  return keys.filter((key) => !known.has(key))
}

/** Whether pages were written that no student can open with the group mode and grouping of now. */
async function hidesPages(ctx: Context, activity: Activity, mode: string): Promise<boolean> {
  if (mode === 'individual') return false
  const groups = groupMode(activity, found(await findCourse(ctx, activity.course_id)))
  const open = groups === 'none' ? [] : (await groupsIn(ctx, activity)).map((group) => `g${group.id}`)
  if (groups !== 'separate') open.push('all')
  const hidden = await ctx.db
    .selectFrom('wiki_pages')
    .select('id')
    .where('activity_id', '=', activity.id)
    .where('deleted_at', 'is', null)
    .$if(open.length > 0, (query) => query.where('space', 'not in', open))
    .limit(1)
    .executeTakeFirst()
  return hidden !== undefined
}

/** One page with what stands around it. Without a space or a title: where this person starts. */
export async function readPage(ctx: Context, activityId: number, asked: { space?: string | undefined; title?: string | undefined }) {
  const wiki = await openWiki(ctx, activityId)
  const spaces = [...(await rights.readableSpaces(ctx, wiki.activity))].map(([value, label]) => ({ value, label }))
  const [first] = spaces
  if (!first) return { mode: wiki.mode, wiki: null }

  const place = await openPlace(ctx, { activityId, space: asked.space || first.value, title: squish(asked.title ?? '') || wiki.firstPage })
  const { activity, mode, firstPage, staff, space, title, page } = place
  const current = page ? await writtenPages(ctx, place).select(['number', 'body', 'written_at', 'writer']).where('wiki_pages.id', '=', page.id).executeTakeFirstOrThrow() : null
  const course = found(await findCourse(ctx, activity.course_id))
  return {
    mode,
    wiki: {
      ...{ spaces, space, title, firstPage, staff },
      canWrite: await canWrite(ctx, place),
      hidesPages: (await canTeach(ctx, course)) && (await hidesPages(ctx, activity, mode)),
      page: current && { ...current, unwritten: await unwrittenIn(ctx, place, current.body) },
    },
  }
}
