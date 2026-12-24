import { z } from 'zod'
import { changedPost, type DisplayMode, displayModes, forumPreferences, markFields, newDiscussion, newReply } from '../../../shared/forums.ts'
import { findActivity } from '../../core/activities.ts'
import type { Context, PersonContext } from '../../core/context.ts'
import { fieldErrors, found, missing, refuse } from '../../core/errors.ts'
import { files } from '../../core/files.ts'
import { scalesFor } from '../../core/gradebook.ts'
import { mine } from '../../core/groups.ts'
import { limit } from '../../core/limits.ts'
import { preferences } from '../../core/preferences.ts'
import { standings } from '../../core/standing.ts'
import { time } from '../../core/time.ts'
import { person, router } from '../../core/trpc.ts'
import { isAnnouncements } from '../../rights/discussion.ts'
import { findCourse } from '../../rights/facts.ts'
import { type Answer, allow, discussion as discussionRights, post as postRights, activity as rights } from '../../rights/index.ts'
import { filesOf, groupMenu, personOf, readBoard, topOf } from './board.ts'
import * as discussions from './discussions.ts'
import { canChoose, type Discussion, headingOf, me, openForum, type Place, type Post, placeOf } from './forum.ts'
import { findSubscriber, gradeStudent, readGrading, readSubscribers } from './people.ts'
import { rate } from './ratings.ts'
import { searchForum } from './search.ts'
import { readDiscussion } from './show.ts'
import { chooseDiscussion, chooseForum, followed } from './subscriptions.ts'
import { choose as chooseTracking, markRead } from './tracking.ts'

const id = z.number().int().positive()
const page = z.number().int().min(1).max(1_000_000).default(1).catch(1)
/** The id of a group, from the address. Nonsense there means everyone. */
const group = z.preprocess(Number, id).optional().catch(undefined)
const inForum = z.object({ activityId: id })
const inDiscussion = z.object({ discussionId: id })
const inPost = inDiscussion.extend({ postId: id })
const on = z.boolean()

type Opened = { place: Place; discussion: Discussion }

/** 404 for a discussion that was removed or that is not there for this person. */
async function openDiscussion(ctx: Context, discussionId: number): Promise<Opened> {
  const discussion = found(await ctx.db.selectFrom('discussions').selectAll().where('id', '=', discussionId).where('deleted_at', 'is', null).executeTakeFirst())
  allow(await discussionRights.view(ctx, discussion))
  return { discussion, place: await placeOf(ctx, await findActivity(ctx, discussion.activity_id)) }
}

async function openToStaff(ctx: Context, discussionId: number): Promise<Opened> {
  const opened = await openDiscussion(ctx, discussionId)
  allow(await discussionRights.moderate(ctx, opened.discussion))
  return opened
}

type Ask = (ctx: Context, post: Post) => Promise<Answer>
/** Looked up in this discussion, and only if this person may read it. */
async function openPost(ctx: Context, discussionId: number, postId: number, ask: Ask): Promise<Opened & { post: Post }> {
  const opened = await openDiscussion(ctx, discussionId)
  const post = found(
    await ctx.db.selectFrom('posts').selectAll().where('id', '=', postId).where('discussion_id', '=', discussionId).where('deleted_at', 'is', null).executeTakeFirst(),
  )
  allow(await postRights.view(ctx, post))
  allow(await ask(ctx, post))
  return { ...opened, post }
}

/** The post that a reply is for: the first one unless another is given. */
const openAnswered = async (ctx: Context, discussionId: number, postId?: number | null) =>
  openPost(ctx, discussionId, postId ?? (await discussions.openingOf(ctx, (await openDiscussion(ctx, discussionId)).discussion.id)).id, postRights.reply)

async function openToStart(ctx: Context, activityId: number): Promise<Place> {
  const place = await openForum(ctx, activityId)
  allow(await discussionRights.create(ctx, place.activity))
  return place
}

async function openToMarkers(ctx: Context, activityId: number): Promise<Place> {
  const place = await openForum(ctx, activityId)
  if (!place.staff) refuse()
  return place
}

const demandChoice = ({ forum }: Place): void => {
  if (!canChoose(forum)) refuse()
}

/** Staff can answer a student so that only that student sees it. */
const canBePrivate = async (ctx: Context, { activity, staff }: Place, post: Post): Promise<boolean> =>
  staff && (await standings(ctx, [activity.course_id], [post.user_id]))(activity.course_id, post.user_id).learns

const follows = (ctx: PersonContext) => preferences.get(ctx, me(ctx), 'forum_auto_subscribe', true)

export const forumsRouter = router({
  /* The list */

  board: person
    .input(
      inForum.extend({
        sort: z.enum(['title', 'starter', 'replies', 'last']).default('last').catch('last'),
        dir: z.enum(['asc', 'desc']).default('desc').catch('desc'),
        page,
        group,
      }),
    )
    .query(async ({ ctx, input }) => readBoard(ctx, await openForum(ctx, input.activityId), input)),

  search: person.input(inForum.extend({ words: z.string().max(200) })).query(async ({ ctx, input }) => {
    const place = await openForum(ctx, input.activityId)
    limit(`forum search ${me(ctx)}`, 60, 60)
    return { top: await topOf(ctx, place), posts: await searchForum(ctx, place, input.words) }
  }),

  subscribe: person.input(inForum.extend({ on })).mutation(async ({ ctx, input }) => {
    const place = await openForum(ctx, input.activityId)
    demandChoice(place)
    await chooseForum(ctx, input.activityId, me(ctx), input.on)
  }),

  track: person.input(inForum.extend({ on })).mutation(async ({ ctx, input }) => {
    await openForum(ctx, input.activityId)
    await chooseTracking(ctx, input.activityId, input.on)
  }),

  markAllRead: person.input(inForum).mutation(async ({ ctx, input }) => markRead(ctx, await openForum(ctx, input.activityId))),

  /* A new discussion */

  startForm: person.input(inForum).query(async ({ ctx, input }) => {
    const place = await openToStart(ctx, input.activityId)
    const { forum, staff } = place
    return {
      top: await topOf(ctx, place),
      announcement: isAnnouncements(forum),
      staff,
      groups: await postingGroups(ctx, place),
      files: filesOf(forum),
      canChoose: canChoose(forum),
      subscribe: await follows(ctx),
      allowance: await discussions.allowance(ctx, place, me(ctx)),
    }
  }),

  start: person.input(newDiscussion).mutation(async ({ ctx, input }) => {
    const place = await openToStart(ctx, input.activityId)
    const groups = await postingGroups(ctx, place)
    const groupId = input.group_id ?? null
    // Only staff may leave it empty, which means everyone.
    if (groupId === null ? groups.length > 0 && !place.staff : !groups.some((one) => one.id === groupId)) fieldErrors({ group_id: 'Choose a group.' })

    const { id } = await discussions.start(ctx, place, me(ctx), input.title, input.body, {
      uploads: input.uploads,
      subscribe: input.subscribe,
      group_id: groupId,
      ...(place.staff && {
        is_pinned: input.is_pinned,
        mail_now: input.mail_now,
        display_from: await time.toUtc(ctx, input.display_from ?? null, 'display_from'),
        display_until: await time.toUtc(ctx, input.display_until ?? null, 'display_until'),
      }),
    })
    return { id }
  }),

  /* One discussion */

  /** post: opens the page that this post is on. */
  thread: person.input(inDiscussion.extend({ page, post: id.nullish().catch(null) })).query(async ({ ctx, input }) => {
    const { place, discussion } = await openDiscussion(ctx, input.discussionId)
    return readDiscussion(ctx, place, discussion, input)
  }),

  /** The page has shown these posts. Apart from the question for them, because a question changes nothing. */
  seen: person.input(inDiscussion.extend({ postIds: z.array(id).max(10_000) })).mutation(async ({ ctx, input }) => {
    const { place } = await openDiscussion(ctx, input.discussionId)
    await markRead(ctx, place, input)
  }),

  markRead: person.input(inDiscussion).mutation(async ({ ctx, input }) => {
    const { place } = await openDiscussion(ctx, input.discussionId)
    await markRead(ctx, place, input)
  }),

  setMode: person
    .input(z.object({ mode: z.enum(Object.keys(displayModes) as [DisplayMode, ...DisplayMode[]]) }))
    .mutation(({ ctx, input }) => preferences.set(ctx, me(ctx), 'forum_displaymode', input.mode)),

  follow: person.input(inDiscussion.extend({ on })).mutation(async ({ ctx, input }) => {
    const { place } = await openDiscussion(ctx, input.discussionId)
    demandChoice(place)
    await chooseDiscussion(ctx, input.discussionId, me(ctx), input.on)
  }),

  star: person.input(inDiscussion.extend({ on })).mutation(async ({ ctx, input }) => {
    await openDiscussion(ctx, input.discussionId)
    await discussions.star(ctx, input.discussionId, me(ctx), input.on)
  }),

  pin: person.input(inDiscussion.extend({ on })).mutation(async ({ ctx, input }) => {
    const { place } = await openToStaff(ctx, input.discussionId)
    await discussions.pin(ctx, place, input.discussionId, input.on)
  }),

  lock: person.input(inDiscussion.extend({ on })).mutation(async ({ ctx, input }) => {
    await openToStaff(ctx, input.discussionId)
    await discussions.lock(ctx, input.discussionId, input.on)
  }),

  move: person.input(inDiscussion.extend({ activityId: id })).mutation(async ({ ctx, input }) => {
    const { place, discussion } = await openToStaff(ctx, input.discussionId)
    const other = (await discussions.otherForums(ctx, place.activity)).find((forum) => forum.id === input.activityId) ?? missing()
    await discussions.move(ctx, place, discussion, await placeOf(ctx, await findActivity(ctx, other.id)))
  }),

  remove: person.input(inDiscussion).mutation(async ({ ctx, input }) => {
    const { place, discussion } = await openToStaff(ctx, input.discussionId)
    await discussions.remove(ctx, place, discussion)
  }),

  /* Posts */

  replyForm: person.input(inDiscussion.extend({ postId: id.nullish() })).query(async ({ ctx, input }) => {
    const { place, discussion, post } = await openAnswered(ctx, input.discussionId, input.postId)
    const author = await ctx.db.selectFrom('users').select(['name', 'avatar_file_id']).where('id', '=', post.user_id).executeTakeFirstOrThrow()
    const heading = headingOf(post, discussion.title)
    return {
      top: await topOf(ctx, place),
      title: discussion.title,
      answered: { id: post.id, heading, author: personOf(author.name, author.avatar_file_id), created_at: post.created_at, body: post.body },
      // As long as a subject can be.
      subject: (post.parent_id === null ? `Re: ${heading}` : heading).slice(0, 255),
      staff: place.staff,
      files: filesOf(place.forum),
      canChoose: canChoose(place.forum),
      subscribe: (await followed(ctx, place.forum, [discussion.id])).size > 0 || (await follows(ctx)),
      canBePrivate: await canBePrivate(ctx, place, post),
      allowance: await discussions.allowance(ctx, place, me(ctx)),
    }
  }),

  reply: person.input(newReply).mutation(async ({ ctx, input }) => {
    const { place, discussion, post: parent } = await openAnswered(ctx, input.discussionId, input.postId)
    const post = await discussions.reply(ctx, place, discussion, me(ctx), input.body, {
      parent,
      subject: input.subject,
      uploads: input.uploads,
      subscribe: input.subscribe,
      privately: input.privately && (await canBePrivate(ctx, place, parent)),
      mail_now: input.mail_now && place.staff,
    })
    return { id: post.id, discussion_id: post.discussion_id }
  }),

  edit: person.input(changedPost).mutation(async ({ ctx, input }) => {
    const { place, post } = await openPost(ctx, input.discussionId, input.postId, postRights.update)
    if (post.parent_id === null && input.subject.length > 200) fieldErrors({ subject: 'Use at most 200 characters.' })
    await discussions.edit(ctx, place, post, me(ctx), input)
  }),

  removeFile: person.input(inPost.extend({ fileId: id })).mutation(async ({ ctx, input }) => {
    const { post } = await openPost(ctx, input.discussionId, input.postId, postRights.update)
    const file = (await files.of(ctx, 'post', post.id, 'content')).find((one) => one.id === input.fileId) ?? missing()
    await files.remove(ctx, file)
  }),

  removePost: person.input(inPost).mutation(async ({ ctx, input }) => {
    const { place, post } = await openPost(ctx, input.discussionId, input.postId, postRights.delete)
    await discussions.removePost(ctx, place, post)
  }),

  /** Null takes the rating back. */
  rate: person.input(inPost.extend({ rating: z.number().int().min(0).nullable() })).mutation(async ({ ctx, input }) => {
    const { place, post } = await openPost(ctx, input.discussionId, input.postId, postRights.rate)
    const { rating_max: most } = place.forum
    if (input.rating !== null && input.rating > most) fieldErrors({ rating: `Choose a rating from 0 to ${most}.` })
    await rate(ctx, place, post, input.rating)
  }),

  /* For staff */

  grading: person.input(inForum.extend({ page, group })).query(async ({ ctx, input }) => {
    const place = await openForum(ctx, input.activityId)
    return { ...(await readGrading(ctx, place, input)), top: await topOf(ctx, place) }
  }),

  grade: person
    .input(inForum.extend({ userId: id }).extend(markFields.shape))
    .mutation(async ({ ctx, input }) => gradeStudent(ctx, await openForum(ctx, input.activityId), input.userId, input.points ?? null, input.feedback)),

  subscribers: person.input(inForum.extend({ search: z.string().max(100).default(''), page })).query(async ({ ctx, input }) => {
    const place = await openToMarkers(ctx, input.activityId)
    const canChange = canChoose(place.forum) && (await rights.update(ctx, place.activity)) === 'yes'
    return { ...(await readSubscribers(ctx, place, input)), top: await topOf(ctx, place), canChange }
  }),

  subscribePerson: person.input(inForum.extend({ userId: id, on })).mutation(async ({ ctx, input }) => {
    const place = await openToMarkers(ctx, input.activityId)
    allow(await rights.update(ctx, place.activity))
    demandChoice(place)
    await chooseForum(ctx, input.activityId, (await findSubscriber(ctx, place, input.userId)).id, input.on)
  }),

  /** For the settings of a forum. */
  scales: person.input(z.object({ courseId: id })).query(async ({ ctx, input }) => {
    allow(await rights.create(ctx, found(await findCourse(ctx, input.courseId))))
    return (await scalesFor(ctx, input.courseId)).map(({ id, name }) => ({ id, name }))
  }),

  /* What each person chooses for all forums */

  preferences: person.query(async ({ ctx }) => ({
    digest: await preferences.get(ctx, me(ctx), 'forum_digest', 'none'),
    subscribe: await follows(ctx),
    track: await preferences.get(ctx, me(ctx), 'forum_track_read', true),
  })),

  savePreferences: person.input(forumPreferences).mutation(async ({ ctx, input }) => {
    await preferences.set(ctx, me(ctx), 'forum_digest', input.digest)
    await preferences.set(ctx, me(ctx), 'forum_auto_subscribe', input.subscribe)
    await preferences.set(ctx, me(ctx), 'forum_track_read', input.track)
  }),
})

/** The groups this person may post to: staff any they can see, students their own. */
async function postingGroups(ctx: Context, place: Place): Promise<{ id: number; name: string }[]> {
  const menu = await groupMenu(ctx, place)
  if (!menu || place.staff) return menu?.groups ?? []
  return (await mine(ctx, place.activity, me(ctx))).map(({ id, name }) => ({ id, name }))
}
