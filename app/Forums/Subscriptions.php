<?php

namespace App\Forums;

use App\Models\Activity;
use App\Models\Discussion;
use App\Models\Enrolment;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Query\Builder as Query;
use Illuminate\Support\Facades\DB;

/**
 * Who is told about new posts. A choice for one discussion beats the choice for its forum,
 * which beats the forum's subscription mode. The only writer of both subscription tables.
 */
final class Subscriptions
{
    /** Forced and disabled forums leave no choice. */
    public static function canChoose(Activity $activity): bool
    {
        return in_array($activity->forum->subscriptionMode(), ['optional', 'auto'], true);
    }

    public static function toForum(Activity $activity, User $user): bool
    {
        return match ($activity->forum->subscriptionMode()) {
            'forced' => true,
            'disabled' => false,
            default => (bool) (DB::table('forum_subscriptions')->where('activity_id', $activity->id)->where('user_id', $user->id)
                ->value('is_subscribed') ?? $activity->forum->subscriptionMode() === 'auto'),
        };
    }

    public static function toDiscussion(Discussion $discussion, User $user): bool
    {
        return self::ofDiscussions($discussion->activity, $user, [$discussion->id])[$discussion->id];
    }

    /**
     * @param  list<int>  $discussionIds  of this forum
     * @return array<int, bool> keyed by discussion id
     */
    public static function ofDiscussions(Activity $activity, User $user, array $discussionIds): array
    {
        $forum = self::toForum($activity, $user);
        $own = self::canChoose($activity)
            ? DB::table('discussion_subscriptions')->where('user_id', $user->id)->whereIn('discussion_id', $discussionIds)
                ->pluck('is_subscribed', 'discussion_id')
            : collect();

        return collect($discussionIds)->mapWithKeys(fn (int $id) => [$id => (bool) ($own[$id] ?? $forum)])->all();
    }

    /** Also drops this person's choices for single discussions, so the forum switch does what it says. */
    public static function chooseForum(Activity $activity, User $user, bool $on): void
    {
        DB::transaction(function () use ($activity, $user, $on) {
            DB::table('discussion_subscriptions')->where('user_id', $user->id)
                ->whereIn('discussion_id', Discussion::withTrashed()->where('activity_id', $activity->id)->select('id'))->delete();

            self::write('forum_subscriptions', ['activity_id' => $activity->id, 'user_id' => $user->id], $on);
        });
    }

    public static function chooseDiscussion(Discussion $discussion, User $user, bool $on): void
    {
        self::write('discussion_subscriptions', ['discussion_id' => $discussion->id, 'user_id' => $user->id], $on);
    }

    /**
     * Everyone to tell about this discussion, apart from suspended and erased people.
     * Whether each may read it is checked when the notice is sent.
     *
     * @return Builder<User>
     */
    public static function audience(Discussion $discussion): Builder
    {
        $mode = $discussion->activity->forum->subscriptionMode();
        $users = User::query()->whereNull('suspended_at')->whereNull('erased_at');
        $enrolled = Enrolment::query()->active()->where('course_id', $discussion->activity->course_id)->select('user_id');

        $forDiscussion = fn (?bool $choice): Query => DB::table('discussion_subscriptions')->select('user_id')
            ->where('discussion_id', $discussion->id)->when($choice !== null, fn (Query $q) => $q->where('is_subscribed', $choice));
        $forForum = fn (?bool $choice): Query => DB::table('forum_subscriptions')->select('user_id')
            ->where('activity_id', $discussion->activity_id)->when($choice !== null, fn (Query $q) => $q->where('is_subscribed', $choice));

        return match ($mode) {
            'disabled' => $users->whereRaw('1 = 0'),
            'forced' => $users->whereIn('id', $enrolled),
            default => $users->where(fn (Builder $either) => $either
                ->whereIn('id', $forDiscussion(true))
                ->orWhere(fn (Builder $byForum) => $byForum
                    ->whereNotIn('id', $forDiscussion(null))
                    ->where(fn (Builder $forum) => $forum
                        ->whereIn('id', $forForum(true))
                        ->when($mode === 'auto', fn (Builder $auto) => $auto
                            ->orWhere(fn (Builder $q) => $q->whereIn('id', $enrolled)->whereNotIn('id', $forForum(null))))))),
        };
    }

    /** @param  array<string, int>  $key */
    private static function write(string $table, array $key, bool $on): void
    {
        DB::table($table)->upsert(
            [[...$key, 'is_subscribed' => $on, 'created_at' => now(), 'updated_at' => now()]],
            array_keys($key),
            ['is_subscribed', 'updated_at'],
        );
    }
}
