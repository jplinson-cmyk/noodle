<?php

namespace App\Courses;

use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\User;
use App\Support\LocalTime;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Date;

/**
 * When a student has finished a course. The only writer of enrolments.completed_at and self_completed_at.
 *
 * courses.completion_criteria is null (every tracked activity) or
 * {match: all|any, activities: {match: all|any, ids: [...]}|null, date: UTC text|null, grade: percent|null, self: bool}
 */
final class CourseCompletion
{
    /** Call this after anything that can finish a course, or undo it, for one student. */
    public static function evaluate(Course $course, User $user): void
    {
        if (! $course->tracksCompletion()) {
            return;
        }

        $enrolment = $course->enrolments()->where('user_id', $user->id)->where('role', CourseRole::Student)->first();

        if (! $enrolment) {
            return;
        }

        self::check($course, collect([$enrolment]));
    }

    /** After the conditions change, or when a date passes. Slow in a large course, so requests queue CheckCompletion. */
    public static function evaluateAll(Course $course, bool $unfinishedOnly = false): void
    {
        if (! $course->tracksCompletion()) {
            return;
        }

        $course->enrolments()->active()->where('role', CourseRole::Student)
            ->when($unfinishedOnly, fn ($enrolments) => $enrolments->whereNull('completed_at'))
            ->with('user')->chunkById(200, fn (Collection $enrolments) => self::check($course, $enrolments));
    }

    /** Conditions with a date finish a course while nobody does anything. */
    public static function evaluateDates(): void
    {
        Course::whereNotNull('completion_criteria')->where('completion_enabled', true)
            ->whereHas('enrolments', fn ($enrolments) => $enrolments->active()->where('role', CourseRole::Student)->whereNull('completed_at'))
            ->each(function (Course $course): void {
                $date = $course->completion_criteria['date'] ?? null;

                if ($date !== null && Date::parse($date)->isPast()) {
                    self::evaluateAll($course, unfinishedOnly: true); // a date that passed never undoes anything
                }
            });
    }

    /** Whether this course lets students say themselves that they are done. */
    public static function allowsSelf(Course $course): bool
    {
        return $course->tracksCompletion() && ($course->completion_criteria['self'] ?? false);
    }

    /** Authorise first: CoursePolicy@completeSelf. */
    public static function completeSelf(Course $course, User $user): void
    {
        $course->enrolments()->where('user_id', $user->id)->where('role', CourseRole::Student)
            ->whereNull('self_completed_at')->update(['self_completed_at' => now()]);

        self::evaluate($course, $user);
    }

    /**
     * Each condition with whether these students meet it, for the report and the student's own page.
     *
     * @param  Collection<int, Enrolment>  $enrolments
     * @return array{labels: array<string, string>, met: array<int, array<string, bool>>} met is keyed by user id
     */
    public static function conditions(Course $course, Collection $enrolments): array
    {
        $criteria = $course->completion_criteria ?? ['activities' => ['match' => 'all', 'ids' => null]];
        $labels = [];
        $met = $enrolments->mapWithKeys(fn (Enrolment $enrolment) => [$enrolment->user_id => []])->all();

        $wanted = ($criteria['activities'] ?? null) ? self::wanted($course, $criteria['activities']['ids']) : null;

        // When every chosen activity was hidden or lost its tracking, nobody can do this part, so it does not count.
        if ($wanted !== null && ($wanted->isNotEmpty() || $criteria['activities']['ids'] === null)) {
            $any = $criteria['activities']['match'] === 'any';
            $labels['activities'] = $any
                ? __('Any one of :count activities', ['count' => $wanted->count()])
                : trans_choice(':count activity done|All :count activities done', $wanted->count());

            $finished = ActivityCompletion::whereIn('user_id', array_keys($met))->whereIn('activity_id', $wanted)
                ->groupBy('user_id')->selectRaw('user_id, count(*) as finished')->pluck('finished', 'user_id');

            foreach ($met as $userId => $_) {
                $count = (int) $finished->get($userId, 0);
                $met[$userId]['activities'] = $count > 0 && ($any || $count === $wanted->count());
            }
        }

        if ($criteria['date'] ?? null) {
            $date = Date::parse($criteria['date']);
            $labels['date'] = __('After :date', ['date' => LocalTime::display($date)]);

            foreach ($met as $userId => $_) {
                $met[$userId]['date'] = $date->isPast();
            }
        }

        if (($criteria['grade'] ?? null) !== null) {
            $labels['grade'] = __('Course total of at least :percent%', ['percent' => $criteria['grade']]);
            $percents = self::percents($course, array_keys($met));

            foreach ($met as $userId => $_) {
                $met[$userId]['grade'] = $percents[$userId] !== null && round($percents[$userId], 2) >= $criteria['grade'];
            }
        }

        if ($criteria['self'] ?? false) {
            $labels['self'] = __('Student marked the course complete');

            foreach ($enrolments as $enrolment) {
                $met[$enrolment->user_id]['self'] = $enrolment->self_completed_at !== null;
            }
        }

        return ['labels' => $labels, 'met' => $met];
    }

    /**
     * GradeBook::total() for many students at once, from released marks only: finishing the course must not
     * give away a mark that is still hidden.
     *
     * @param  list<int>  $userIds
     * @return array<int, ?float> keyed by user id
     */
    private static function percents(Course $course, array $userIds): array
    {
        $items = GradeBook::items([$course->id])->where('is_visible', true)->where('type', '!=', 'none')->get();
        $visible = Activity::where('course_id', $course->id)->visibleToStudents()->pluck('id')->flip();
        $grades = Grade::whereIn('grade_item_id', $items->modelKeys())->whereIn('user_id', $userIds)->get()
            ->groupBy('user_id')->map(fn (Collection $own) => $own->keyBy('grade_item_id'));

        return collect($userIds)->mapWithKeys(function (int $userId) use ($items, $visible, $grades) {
            $own = $grades->get($userId, collect());
            $counted = $items->filter(fn (GradeItem $item) => ! $own->get($item->id)?->is_hidden
                && ($item->activity_id === null || $visible->has($item->activity_id) || $own->get($item->id)?->points !== null));

            return [$userId => GradeBook::summarise($counted, $own)['percent']];
        })->all();
    }

    /**
     * @param  ?list<int>  $ids  the chosen activities, or null for all
     * @return Collection<int, int> those of them that count now
     */
    public static function wanted(Course $course, ?array $ids): Collection
    {
        return $ids === null ? self::tracked($course) : self::tracked($course)->intersect($ids)->values();
    }

    /** @return Collection<int, int> ids of the activities that count: tracked and visible to students */
    public static function tracked(Course $course): Collection
    {
        return Activity::where('course_id', $course->id)
            ->where('completion_rule', '!=', CompletionRule::None)
            ->visibleToStudents()
            ->pluck('id');
    }

    /** @param  Collection<int, Enrolment>  $enrolments  students of this course */
    private static function check(Course $course, Collection $enrolments): void
    {
        $tracked = $course->completion_criteria === null ? self::tracked($course) : null;
        $done = $tracked === null ? self::meeting($course, $enrolments) : self::doingAll($tracked, $enrolments);

        foreach ($enrolments as $enrolment) {
            if ($done[$enrolment->user_id] === ($enrolment->completed_at !== null)) {
                continue;
            }

            $enrolment->setRelation('course', $course)->update($done[$enrolment->user_id]
                ? ['completed_at' => now(), 'completed_activity_ids' => $tracked?->all()]
                : ['completed_at' => null, 'completed_activity_ids' => null]);
        }
    }

    /**
     * @param  Collection<int, int>  $tracked
     * @param  Collection<int, Enrolment>  $enrolments
     * @return array<int, bool> keyed by user id
     */
    private static function doingAll(Collection $tracked, Collection $enrolments): array
    {
        $finished = ActivityCompletion::whereIn('user_id', $enrolments->pluck('user_id'))->whereIn('activity_id', $tracked)
            ->toBase()->get(['user_id', 'activity_id'])->groupBy('user_id')->map->pluck('activity_id');

        return $enrolments->mapWithKeys(function (Enrolment $enrolment) use ($tracked, $finished) {
            // Someone who finished before stays finished until one of those activities is undone.
            $wanted = $enrolment->completed_activity_ids === null ? $tracked : $tracked->intersect($enrolment->completed_activity_ids);

            return [$enrolment->user_id => $wanted->isNotEmpty() && $wanted->diff($finished->get($enrolment->user_id, []))->isEmpty()];
        })->all();
    }

    /**
     * @param  Collection<int, Enrolment>  $enrolments
     * @return array<int, bool> keyed by user id
     */
    private static function meeting(Course $course, Collection $enrolments): array
    {
        $any = $course->completion_criteria['match'] === 'any';

        return array_map(
            fn (array $met) => in_array(true, $met, true) && ($any || ! in_array(false, $met, true)),
            self::conditions($course, $enrolments)['met'],
        );
    }
}
