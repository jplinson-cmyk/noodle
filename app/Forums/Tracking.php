<?php

namespace App\Forums;

use App\Models\Activity;
use App\Models\Discussion;
use App\Models\Post;
use App\Models\User;
use App\Support\Preferences;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/** Unread posts. A person's own posts and posts older than two weeks are never unread. The only writer of post_reads. */
final class Tracking
{
    private const DAYS = 14;

    public static function isOffered(Activity $activity, User $user): bool
    {
        return $activity->forum->read_tracking !== 'off' && Preferences::get($user, 'forum_track_read', true);
    }

    public static function isOn(Activity $activity, User $user): bool
    {
        return self::isOffered($activity, $user) && ! in_array($activity->id, Preferences::get($user, 'forum_untracked', []));
    }

    public static function choose(Activity $activity, User $user, bool $on): void
    {
        $others = array_values(array_diff(Preferences::get($user, 'forum_untracked', []), [$activity->id]));

        Preferences::set($user, 'forum_untracked', $on ? $others : [...$others, $activity->id]);
    }

    /**
     * How many unread posts each discussion has for this person. Discussions without any are left out.
     *
     * @return Collection<int, int> keyed by discussion id
     */
    public static function unread(Activity $activity, User $user): Collection
    {
        return self::isOn($activity, $user)
            ? self::query([$activity], $user)
                ->groupBy('posts.discussion_id')
                ->selectRaw('posts.discussion_id, count(*) as total')
                ->pluck('total', 'discussion_id')
            : collect();
    }

    /**
     * For the course page: unread posts of several forums at once, in one query.
     *
     * @param  Collection<int, Activity>  $forums  with forum loaded
     * @return Collection<int, int> keyed by activity id. Forums without any are left out.
     */
    public static function unreadIn(Collection $forums, User $user): Collection
    {
        $tracked = $forums->filter(fn (Activity $activity) => $activity->forum && self::isOn($activity, $user));

        return $tracked->isEmpty() ? collect() : self::query($tracked, $user)
            ->join('discussions', 'discussions.id', '=', 'posts.discussion_id')
            ->groupBy('discussions.activity_id')
            ->selectRaw('discussions.activity_id, count(*) as total')
            ->pluck('total', 'activity_id');
    }

    /**
     * These posts are on the screen now, so they are read.
     *
     * @param  Collection<int, Post>  $posts
     * @return list<int> the ones that were new, to mark on the page. Empty when this person does not track the forum.
     */
    public static function show(Activity $activity, User $user, Collection $posts): array
    {
        $ids = $posts->filter(fn (Post $post) => ! $post->trashed() && $post->user_id !== $user->id
            && $post->created_at->gte(now()->subDays(self::DAYS)))->pluck('id');
        $new = $ids->diff(DB::table('post_reads')->where('user_id', $user->id)->whereIn('post_id', $ids)->pluck('post_id'))->values()->all();
        self::write($user, $new);

        return self::isOn($activity, $user) ? $new : [];
    }

    /** Without a discussion, everything this person may read in the forum. */
    public static function markRead(Activity $activity, User $user, ?Discussion $discussion = null): void
    {
        self::write($user, self::query([$activity], $user)
            ->when($discussion, fn (Builder $posts) => $posts->where('posts.discussion_id', $discussion->id))
            ->pluck('posts.id')->all());
    }

    /** Marks older than the time a post can be unread have no use any more. */
    public static function prune(): void
    {
        DB::table('post_reads')->where('created_at', '<', now()->subDays(self::DAYS))->delete();
    }

    /** @param  list<int>  $postIds */
    private static function write(User $user, array $postIds): void
    {
        foreach (array_chunk($postIds, 500) as $ids) {
            DB::table('post_reads')->insertOrIgnore(array_map(
                fn (int $id) => ['post_id' => $id, 'user_id' => $user->id, 'created_at' => now(), 'updated_at' => now()], $ids));
        }
    }

    /**
     * @param  iterable<Activity>  $forums  at least one
     * @return Builder<Post>
     */
    private static function query(iterable $forums, User $user): Builder
    {
        return Post::query()
            ->where(function (Builder $any) use ($forums, $user) {
                foreach ($forums as $activity) {
                    $any->orWhere(fn (Builder $one) => $one
                        ->whereIn('posts.discussion_id', Discussion::query()->listedFor($user, $activity)->select('discussions.id'))
                        ->readableBy($user, $activity));
                }
            })
            ->where('posts.user_id', '!=', $user->id)
            ->where('posts.created_at', '>=', now()->subDays(self::DAYS))
            ->whereNotIn('posts.id', DB::table('post_reads')->where('user_id', $user->id)->select('post_id'));
    }
}
