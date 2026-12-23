<?php

namespace App\Badges;

use App\Availability\Availability;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Badge;
use App\Models\BadgeAward;
use App\Models\User;
use App\Notifications\Profile\BadgeAwarded;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Str;

/** The only writer of badge awards. Callers authorise first. */
final class Badges
{
    /** @return Builder<BadgeAward> newest first */
    public static function heldBy(User $user): Builder
    {
        return BadgeAward::query()
            ->where('user_id', $user->id)
            ->with(['badge.image', 'badge.course'])
            ->latest('awarded_at')
            ->latest('id');
    }

    /** Nothing happens when the person already has it. Nobody means the system gave it. */
    public static function give(Badge $badge, User $person, ?User $by = null): void
    {
        if ($badge->status !== 'active') {
            return;
        }

        $award = BadgeAward::firstOrCreate(
            ['badge_id' => $badge->id, 'user_id' => $person->id],
            ['awarded_by' => $by?->id, 'awarded_at' => now(), 'hash' => Str::random(40)],
        );

        if ($award->wasRecentlyCreated) {
            $person->notify(new BadgeAwarded($award->setRelation('badge', $badge)));
        }
    }

    /** Takes back a badge that was given by hand. One that was earned would only return at the next check. */
    public static function takeBack(BadgeAward $award): void
    {
        abort_if($award->awarded_by === null, 422);
        $award->delete();
    }

    /** @return Builder<User> people who can be given this badge by hand */
    public static function candidates(Badge $badge): Builder
    {
        return User::query()
            ->whereNull('suspended_at')
            ->whereNull('erased_at')
            ->when($badge->course_id, fn (Builder $query) => $query->whereHas('enrolments', fn (Builder $enrolment) => $enrolment->active()
                ->where('course_id', $badge->course_id)->where('role', CourseRole::Student)))
            ->whereNotIn('id', $badge->awards()->select('user_id'));
    }

    /** Gives course badges to everyone who has earned them, or only looks at one person or badge. */
    public static function review(?Badge $only = null, ?User $person = null, ?int $courseId = null): void
    {
        $badges = Badge::query()
            ->where('status', 'active')
            ->whereHas('course')
            ->when($only, fn (Builder $query) => $query->whereKey($only->id))
            ->when($courseId, fn (Builder $query) => $query->where('course_id', $courseId))
            ->get();

        foreach ($badges as $badge) {
            self::earners($badge)
                ?->when($person, fn (Builder $query) => $query->whereKey($person->id))
                ->whereNotIn('id', $badge->awards()->select('user_id'))
                ->each(fn (User $student) => self::give($badge, $student));
        }
    }

    /** @return Builder<User>|null null when only a person can give this badge */
    private static function earners(Badge $badge): ?Builder
    {
        $criteria = $badge->criteria ?? [];
        $activities = Activity::where('course_id', $badge->course_id)->whereIn('id', $criteria['activities'] ?? [])->pluck('id');
        $byCourse = (bool) ($criteria['course'] ?? false);

        if (! $byCourse && $activities->isEmpty()) {
            return null;
        }

        return User::query()
            ->whereNull('suspended_at')
            ->where(fn (Builder $either) => $either
                ->when($byCourse, fn (Builder $query) => $query->orWhereHas('enrolments', fn (Builder $enrolment) => $enrolment->active()
                    ->where('course_id', $badge->course_id)->where('role', CourseRole::Student)->whereNotNull('completed_at')))
                ->when($activities->isNotEmpty(), fn (Builder $query) => $query->orWhere(fn (Builder $work) => $work
                    ->whereHas('enrolments', fn (Builder $enrolment) => $enrolment->active()
                        ->where('course_id', $badge->course_id)->where('role', CourseRole::Student))
                    ->whereIn('id', fn ($done) => $done->select('user_id')->from('activity_completions')
                        ->whereIn('activity_id', $activities)
                        ->groupBy('user_id')
                        ->havingRaw('count(*) >= ?', [($criteria['all'] ?? true) ? $activities->count() : 1])))));
    }

    /**
     * What this person may read of the activities these badges ask for.
     *
     * @param  Collection<int, Badge>  $badges
     * @return Collection<int, string> titles by activity id
     */
    public static function activityTitles(Collection $badges, User $viewer): Collection
    {
        return Activity::whereIn('course_id', $badges->pluck('course_id')->filter())
            ->whereIn('id', $badges->flatMap(fn (Badge $badge) => $badge->criteria['activities'] ?? []))
            ->whereNotIn('id', Availability::hiddenIds($viewer))
            ->visibleToStudents()->pluck('title', 'id');
    }

    /**
     * @param  Collection<int, string>  $titles  from activityTitles()
     * @return list<string> how to earn it, in words
     */
    public static function criteriaText(Badge $badge, Collection $titles): array
    {
        $criteria = $badge->criteria ?? [];
        $titles = $titles->only($criteria['activities'] ?? []);

        return array_values(array_filter([
            $criteria['course'] ?? false ? __('Complete the course.') : null,
            $titles->isEmpty() ? null : (($criteria['all'] ?? true)
                ? __('Complete all of these: :titles.', ['titles' => $titles->implode(', ')])
                : __('Complete any of these: :titles.', ['titles' => $titles->implode(', ')])),
            $criteria['manual'] ?? false ? __('A teacher or site manager gives it by hand.') : null,
        ]));
    }
}
