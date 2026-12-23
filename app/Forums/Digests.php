<?php

namespace App\Forums;

use App\Models\Activity;
use App\Models\Discussion;
use App\Models\Post;
use App\Models\User;
use App\Notifications\Forums\ForumDigest;
use App\Support\Preferences;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Date;

/** The daily forum email for people who do not want one for each post. */
final class Digests
{
    public const CHOICES = ['none', 'full', 'subjects'];

    /** Returns how many people were sent one. Announcements are left out: those went out at once. */
    public static function send(): int
    {
        $sent = 0;

        // People who can still change a post are left alone until tomorrow.
        $until = now()->subMinutes(Discussions::editMinutes());

        User::query()
            ->whereHas('preferences', fn ($preference) => $preference->where('name', 'forum_digest'))
            ->whereNull('suspended_at')->whereNull('erased_at')->where('email_notifications', true)
            ->with(['preferences', 'enrolments'])
            ->each(function (User $user) use (&$sent, $until) {
                $kind = Preferences::get($user, 'forum_digest', 'none');

                if ($kind === 'none') {
                    return;
                }

                $last = Preferences::get($user, 'forum_digest_until');
                $posts = Post::query()
                    ->with(['user', 'discussion.activity.forum', 'discussion.activity.course', 'discussion.activity.section'])
                    ->where('user_id', '!=', $user->id)
                    ->whereNull('private_to_user_id')
                    ->where('created_at', '>', $last ? Date::parse($last) : now()->subDay())
                    ->where('created_at', '<=', $until)
                    ->whereHas('discussion.activity', fn ($activity) => $activity->whereIn('course_id', $user->enrolments->filter->isCurrent()->pluck('course_id')))
                    ->orderBy('created_at')
                    ->get();
                $posts = $posts->only($posts->groupBy('discussion.activity_id')
                    ->flatMap(fn (Collection $some) => self::wanted($some->first()->discussion->activity, $user, $some))->all());

                Preferences::set($user, 'forum_digest_until', $until->toIso8601String());

                if ($posts->isNotEmpty()) {
                    $user->notify(new ForumDigest($posts, $kind === 'full'));
                    $sent++;
                }
            });

        return $sent;
    }

    /**
     * Which of these posts of one forum this person follows and may read. Asks per forum, never per post.
     *
     * @param  Collection<int, Post>  $posts
     * @return Collection<int, int> ids
     */
    private static function wanted(Activity $activity, User $user, Collection $posts): Collection
    {
        if ($activity->forum->isAnnouncements() || $user->cannot('view', $activity)) {
            return collect();
        }

        $follows = Subscriptions::ofDiscussions($activity, $user, $posts->pluck('discussion_id')->unique()->values()->all());

        return Post::query()->whereKey($posts->pluck('id'))->whereIn('discussion_id', array_keys(array_filter($follows)))
            ->whereIn('discussion_id', Discussion::query()->listedFor($user, $activity)->select('id'))
            ->readableBy($user, $activity)->pluck('id');
    }
}
