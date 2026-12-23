<?php

namespace App\Forums;

use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\Forum;
use App\Models\Post;
use App\Models\User;
use App\Workshop\Grading;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/** Marks out of rating_max on single posts. Together they make the author's mark for the forum. Callers authorise first. */
final class Ratings
{
    /** Null takes the rating back. */
    public static function rate(Post $post, User $by, ?int $rating): void
    {
        $activity = $post->discussion->activity;

        DB::transaction(function () use ($post, $by, $rating, $activity) {
            $rating === null
                ? $post->raters()->detach($by)
                : $post->raters()->syncWithoutDetaching([$by->id => ['rating' => $rating]]);

            self::recount($activity, $post->user);
        });
    }

    /** Works the author's mark out again after a rating, or after rated posts were moved or removed. */
    public static function recount(Activity $activity, User $author): void
    {
        if ($activity->forum->rating_roles === 'none' || ! $author->learnsIn($activity->course)) {
            return;
        }

        $item = GradeBook::itemFor($activity);
        // Two people rating at once: the second waits here and then counts both ratings.
        GradeBook::hold([$item->id]);
        $mark = self::forAuthor($activity, $author);

        if ($mark !== null || $item->grades()->where('user_id', $author->id)->exists()) {
            GradeBook::record($item, $author, $mark);
        }
    }

    /** Whether this person may rate this post, once they may read its discussion. Never your own. */
    public static function isOpen(Post $post, User $user): bool
    {
        $activity = $post->discussion?->activity;
        $forum = $activity?->forum;

        return $forum && ! $post->trashed() && $post->private_to_user_id === null && $post->user_id !== $user->id
            && ! $forum->rating_from?->isFuture() && ! $forum->rating_to?->isPast()
            && match ($forum->rating_roles) {
                'staff' => $user->canMark($activity->course),
                'all' => $user->canMark($activity->course) || $user->learnsIn($activity->course),
                default => false,
            };
    }

    /** Whether an author may read the ratings of the own posts. They make the mark, so they hide with it. */
    public static function shownTo(Activity $activity, User $author): bool
    {
        $item = $activity->gradeItem;

        return $item === null || Grading::shown($item, $author);
    }

    /** @param  Collection<int, int>  $ratings */
    public static function aggregate(Forum $forum, Collection $ratings): ?float
    {
        if ($ratings->isEmpty()) {
            return null;
        }

        return min((float) $forum->rating_max, round((float) match ($forum->rating_aggregate) {
            'count' => $ratings->count(),
            'maximum' => $ratings->max(),
            'minimum' => $ratings->min(),
            'sum' => $ratings->sum(),
            default => $ratings->avg(),
        }, 2));
    }

    private static function forAuthor(Activity $activity, User $author): ?float
    {
        return self::aggregate($activity->forum, DB::table('post_ratings')
            ->whereIn('post_id', Post::where('user_id', $author->id)
                ->whereHas('discussion', fn ($discussion) => $discussion->where('activity_id', $activity->id))->select('id'))
            ->pluck('rating'));
    }
}
