import { sql } from 'kysely'
import { sectionTitle } from '../../../shared/course.ts'
import type { ForumKind } from '../../../shared/forums.ts'
import type { Context } from '../../core/context.ts'
import { found } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { choices, groupMode } from '../../core/groups.ts'
import { time } from '../../core/time.ts'
import { isAnnouncements, isLocked, isShownNow, create as mayCreate } from '../../rights/discussion.ts'
import { findCourse } from '../../rights/facts.ts'
import { type Answer, canTeach, isYes, activity as rights } from '../../rights/index.ts'
import { otherForums, singleOf } from './discussions.ts'
import { canChoose, type Forum, listed, me, modeOf, type Place, readable, readGradeType } from './forum.ts'
import { followed, followsForum } from './subscriptions.ts'
import { isOffered, isOn, unread } from './tracking.ts'

export const perPage = 25
const sorts = { title: 'discussions.title', starter: 'starter.name', replies: 'replies', last: 'discussions.last_post_at' } as const
export type Sort = keyof typeof sorts

/** What a page may show of a person. */
export const personOf = (name: string, avatarId: number | null) => ({ name, picture: avatarId === null ? null : files.url({ id: avatarId }) })

export const reasonOf = (answer: Answer): string | null => (typeof answer === 'object' ? answer.no : null)

/** The top of every page of a forum: where it is, and the tabs for staff. */
export async function topOf(ctx: Context, { activity, forum, staff }: Place) {
  const row = await ctx.db
    .selectFrom('sections')
    .innerJoin('courses', 'courses.id', 'sections.course_id')
    .leftJoin('activities as parent', 'parent.id', 'sections.parent_activity_id')
    .leftJoin('sections as around', 'around.id', 'parent.section_id')
    .select(['courses.id', 'courses.code', 'courses.format', 'courses.starts_at', 'sections.id as own_id', 'sections.title as own_title', 'sections.position as own_position'])
    .select(['around.id as around_id', 'around.title as around_title', 'around.position as around_position'])
    .where('sections.id', '=', activity.section_id)
    .executeTakeFirstOrThrow()
  const section = {
    id: row.around_id ?? row.own_id,
    title: row.around_title ?? row.own_title,
    position: row.around_position ?? row.own_position,
    parent_activity_id: null,
  }
  const address = `/activities/${activity.id}`
  const links = !staff
    ? []
    : [
        { label: 'Forum', url: address },
        ...(isYes(await rights.update(ctx, activity)) ? [{ label: 'Settings', url: `${address}/edit` }] : []),
        ...((await readGradeType(ctx, forum)) !== 'none' ? [{ label: 'Grade people', url: `${address}/grade-people` }] : []),
        ...(modeOf(forum) !== 'disabled' ? [{ label: 'Subscribers', url: `${address}/subscribers` }] : []),
      ]
  return {
    activityId: activity.id,
    title: activity.title,
    course: { id: row.id, code: row.code },
    section: { id: section.id, title: sectionTitle(section, row, await time.zoneOf(ctx)) },
    links,
  }
}

/** The group menu of a forum. Nothing when it has no groups. */
export async function groupMenu(ctx: Context, { activity }: Place) {
  const course = found(await findCourse(ctx, activity.course_id))
  const mode = groupMode(activity, course)
  if (mode === 'none') return null
  const [groups, teaches] = await Promise.all([choices(ctx, activity), canTeach(ctx, course)])
  return { mode, groups: groups.map(({ id, name }) => ({ id, name })), everyone: teaches || mode === 'visible' }
}

export type BoardList = { sort: Sort; dir: 'asc' | 'desc'; page: number; group?: number | null }

export async function readBoard(ctx: Context, place: Place, { sort, dir, page, group }: BoardList) {
  const { activity, forum, staff } = place
  // A group that was deleted or that this person has left is no choice any more.
  const menu = await groupMenu(ctx, place)
  const chosen = menu?.groups.some((one) => one.id === group) ? (group as number) : null

  const seen = await readable(ctx, place)
  let rows = ctx.db.selectFrom('discussions').where(await listed(ctx, place))
  if (chosen !== null) rows = rows.where((eb) => eb.or([eb('discussions.group_id', 'is', null), eb('discussions.group_id', '=', chosen)]))
  const { total } = await rows.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow()
  const at = Math.min(page, Math.max(1, Math.ceil(total / perPage)))

  const discussions = await rows
    .innerJoin('users as starter', 'starter.id', 'discussions.user_id')
    .leftJoin('groups', 'groups.id', 'discussions.group_id')
    // The count and the last post give nothing away about posts that this person may not read.
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom('posts')
          .innerJoin('users as writer', 'writer.id', 'posts.user_id')
          .select(['posts.id', 'posts.created_at', 'writer.name', 'writer.avatar_file_id'])
          .whereRef('posts.discussion_id', '=', 'discussions.id')
          .where('posts.deleted_at', 'is', null)
          .where('posts.private_to_user_id', 'is', null)
          .where(seen)
          .orderBy('posts.id', 'desc')
          .limit(1)
          .as('last'),
      (join) => join.onTrue(),
    )
    .select([
      'discussions.id',
      'discussions.title',
      'discussions.created_at',
      'discussions.is_pinned',
      'discussions.is_locked',
      'discussions.last_post_at',
      'discussions.unlocked_at',
      'discussions.display_from',
      'discussions.display_until',
      'starter.name as starter_name',
      'starter.avatar_file_id as starter_avatar',
      'groups.name as group_name',
      'last.id as last_id',
      'last.created_at as last_at',
      'last.name as last_name',
      'last.avatar_file_id as last_avatar',
    ])
    .select([
      sql<boolean>`exists (select from discussion_stars where discussion_stars.discussion_id = discussions.id and discussion_stars.user_id = ${me(ctx)})`.as('starred'),
      sql<number>`(select count(*) from posts where posts.discussion_id = discussions.id and posts.parent_id is not null
        and posts.deleted_at is null and posts.private_to_user_id is null and ${seen})`.as('replies'),
    ])
    .orderBy('discussions.is_pinned', 'desc')
    .orderBy('starred', 'desc')
    .orderBy(sql.ref(sorts[sort]), dir)
    .orderBy('discussions.id', 'desc')
    .limit(perPage)
    .offset((at - 1) * perPage)
    .execute()

  const ids = discussions.map((one) => one.id)
  const [news, follows, openings, create] = await Promise.all([
    unread(ctx, place),
    followed(ctx, forum, ids),
    forum.type === 'blog' ? readOpenings(ctx, ids) : null,
    mayCreate(ctx, activity),
  ])

  return {
    kind: forum.type as ForumKind,
    announcements: isAnnouncements(forum),
    staff,
    /** The one discussion of a single simple forum, which has no list. */
    single: forum.type === 'single' ? ((await singleOf(ctx, activity.id))?.id ?? null) : null,
    graded: staff && (await readGradeType(ctx, forum)) !== 'none',
    create: isYes(create),
    createRefusal: reasonOf(create),
    menu,
    group: chosen,
    canChoose: canChoose(forum),
    follows: await followsForum(ctx, forum),
    canTrack: await isOffered(ctx, forum),
    tracks: await isOn(ctx, forum),
    hasUnread: news.size > 0,
    otherForums: staff ? await otherForums(ctx, activity) : [],
    page: at,
    total,
    discussions: discussions.map((one) => ({
      id: one.id,
      title: one.title,
      created_at: one.created_at,
      starter: personOf(one.starter_name, one.starter_avatar),
      group: one.group_name,
      pinned: one.is_pinned,
      locked: isLocked(one, forum),
      hidden: !isShownNow(one),
      starred: one.starred,
      follows: follows.has(one.id),
      replies: one.replies,
      unread: news.get(one.id) ?? 0,
      last: one.last_id === null ? null : { id: one.last_id, at: one.last_at, by: personOf(one.last_name ?? '', one.last_avatar) },
      opening: openings?.get(one.id) ?? null,
    })),
  }
}

/** A blog shows the whole first post of each discussion. */
async function readOpenings(ctx: Context, discussionIds: number[]) {
  if (discussionIds.length === 0) return new Map<number, never>()
  const posts = await ctx.db
    .selectFrom('posts')
    .select(['id', 'discussion_id', 'body'])
    .where('discussion_id', 'in', discussionIds)
    .where('parent_id', 'is', null)
    .where('deleted_at', 'is', null)
    .execute()
  const attached = Map.groupBy(
    await files.of(
      ctx,
      'post',
      posts.map((post) => post.id),
      'content',
    ),
    (file) => file.attachable_id,
  )
  return new Map(posts.map((post) => [post.discussion_id, { body: post.body, files: (attached.get(post.id) ?? []).map(files.view) }]))
}

/** What the forms for a post need to know about files. */
export const filesOf = (forum: Forum) => ({ most: forum.max_attachments, kb: forum.max_attachment_kb })
