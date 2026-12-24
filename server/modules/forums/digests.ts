import { findActivity } from '../../core/activities.ts'
import { type Context, inTransaction } from '../../core/context.ts'
import { notify } from '../../core/notify.ts'
import { preferences } from '../../core/preferences.ts'
import { oneOf } from '../../core/standing.ts'
import { isAnnouncements } from '../../rights/discussion.ts'
import { enrolmentsOf, minutesAgo } from '../../rights/facts.ts'
import { asPerson, isYes, activity as rights } from '../../rights/index.ts'
import { editMinutes } from '../../rights/post.ts'
import { listed, me, placeOf, readable } from './forum.ts'
import { followed } from './subscriptions.ts'

/** The daily email for people who do not want one for each post. Announcements are left out: those went out at once. */
export async function sendDigests(ctx: Context): Promise<void> {
  // A post that its author can still change waits for the next one.
  const until = minutesAgo(await editMinutes(ctx))
  const people = await ctx.db
    .selectFrom('users')
    .innerJoin('user_preferences as choice', 'choice.user_id', 'users.id')
    .selectAll('users')
    .select('choice.value as kind')
    .where('choice.name', '=', 'forum_digest')
    .where('choice.value', 'in', ['"full"', '"subjects"'])
    .where('users.suspended_at', 'is', null)
    .where('users.erased_at', 'is', null)
    .where('users.email_notifications', '=', true)
    .orderBy('users.id')
    .execute()
  const failed: unknown[] = []
  for (const { kind, ...user } of people) {
    // One summary that cannot be made must not keep everybody after it from theirs.
    await inTransaction(asPerson(ctx, user), (ctx) => sendTo(ctx, kind === '"full"', until)).catch((error) => failed.push(error))
  }
  if (failed.length > 0) throw failed[0]
}

async function sendTo(ctx: Context, full: boolean, until: Date): Promise<void> {
  const last = await preferences.get<string | null>(ctx, me(ctx), 'forum_digest_until', null)
  const courseIds = (await enrolmentsOf(ctx, me(ctx))).map((enrolment) => enrolment.course_id)
  const news = ctx.db
    .selectFrom('posts')
    .innerJoin('discussions', 'discussions.id', 'posts.discussion_id')
    .where('posts.deleted_at', 'is', null)
    .where('posts.private_to_user_id', 'is', null)
    .where('posts.user_id', '!=', me(ctx))
    .where('posts.created_at', '>', last ? new Date(last) : minutesAgo(24 * 60))
    .where('posts.created_at', '<=', until)
  const forums = await news
    .innerJoin('activities', 'activities.id', 'discussions.activity_id')
    .select('activities.id')
    .distinct()
    .where('activities.course_id', '=', oneOf(courseIds))
    .where('activities.deleted_at', 'is', null)
    .orderBy('activities.id')
    .execute()

  const postIds: number[] = []
  for (const { id } of forums) {
    const activity = await findActivity(ctx, id)
    if (!isYes(await rights.view(ctx, activity))) continue
    const place = await placeOf(ctx, activity)
    if (isAnnouncements(place.forum)) continue
    const posts = await news
      .where(await listed(ctx, place))
      .where(await readable(ctx, place))
      .select(['posts.id', 'posts.discussion_id'])
      .execute()
    const follows = await followed(ctx, place.forum, [...new Set(posts.map((post) => post.discussion_id))])
    postIds.push(...posts.filter((post) => follows.has(post.discussion_id)).map((post) => post.id))
  }

  await preferences.set(ctx, me(ctx), 'forum_digest_until', until.toISOString())
  if (postIds.length > 0) await notify(ctx, me(ctx), { type: 'forum.digest', title: 'New in your forums', url: '/preferences/forum', data: { postIds, full } })
}
