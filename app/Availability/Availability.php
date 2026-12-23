<?php

namespace App\Availability;

use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Section;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;

/** "Restrict access" on activities and sections. Hiding and the activity dates are separate: see Activity::availability(). */
final class Availability
{
    /** Blade partial for the activity and section forms, which use the EditsAvailability trait. */
    public const string editorView = 'livewire.availability.editor';

    /** Safe to call for every row of a page: the answers are read once per course and person. */
    public static function check(Activity|Section $item, User $user): Result
    {
        $facts = Facts::of($user, $item->course_id);
        $own = $item instanceof Activity ? $facts->activityTree($item->id) : $facts->sectionTree($item->id);
        $outer = self::outer($item, $facts);

        if ($own === null && $outer === []) {
            return new Result;
        }

        $course = $facts->course();

        if (! $course) {
            return new Result(open: false, shown: false);
        }

        if ($user->canMark($course)) {
            return new Result(reasons: $own === null ? [] : self::unmet($own, $facts, staff: true));
        }

        return match (true) {
            ! self::isListed($own, $outer, $facts) => new Result(open: false, shown: false),
            $own === null || Conditions::holds($own, $facts) => new Result,
            default => new Result(open: false, reasons: self::unmet($own, $facts, staff: false)),
        };
    }

    /** check()->shown for a student. Never writes reasons, so the text of a reason can ask it about another activity. */
    public static function shows(Activity $activity, Facts $facts): bool
    {
        return self::isListed($facts->activityTree($activity->id), self::outer($activity, $facts), $facts);
    }

    /**
     * The inside of a closed section is not listed, whatever its own restrictions say.
     *
     * @param  ?array<string, mixed>  $own
     * @param  list<array<string, mixed>>  $outer
     */
    private static function isListed(?array $own, array $outer, Facts $facts): bool
    {
        return collect($outer)->every(fn (array $tree) => Conditions::holds($tree, $facts))
            && ($own === null || Conditions::holds($own, $facts) || self::isShown($own, $facts));
    }

    /**
     * Activities this student must not know about. For query scopes, where check() cannot run.
     *
     * @return list<int>
     */
    public static function hiddenIds(User $user): array
    {
        return self::idsWhere($user, fn (Result $result) => ! $result->shown);
    }

    /**
     * Activities this student cannot go into, hidden ones included.
     *
     * @return list<int>
     */
    public static function closedIds(User $user): array
    {
        return self::idsWhere($user, fn (Result $result) => ! $result->open);
    }

    /** @return list<int> */
    private static function idsWhere(User $user, callable $test): array
    {
        $courses = $user->enrolments->filter->isCurrent()->where('role', CourseRole::Student)->pluck('course_id');

        return Activity::whereIn('course_id', $courses)
            ->where(fn (Builder $either) => $either->whereNotNull('availability')
                ->orWhereHas('section', fn (Builder $section) => $section->whereNotNull('availability')->orWhereNotNull('parent_activity_id')))
            ->get(['id', 'course_id', 'section_id'])
            ->filter(fn (Activity $activity) => $test(self::check($activity, $user)))
            ->pluck('id')->all();
    }

    /**
     * The restrictions of whatever this sits in: its section, and for a subsection the section around that.
     *
     * @return list<array<string, mixed>>
     */
    private static function outer(Activity|Section $item, Facts $facts): array
    {
        $trees = [];
        $sectionId = $item instanceof Activity ? ($item->section_id ?? Activity::whereKey($item->id)->value('section_id')) : null;
        $activityId = $item instanceof Section ? $facts->parentOf($item->id) : null;

        while ($sectionId || $activityId) {
            if ($sectionId) {
                $trees[] = $facts->sectionTree($sectionId);
                [$sectionId, $activityId] = [null, $facts->parentOf($sectionId)];
            } else {
                $trees[] = $facts->activityTree($activityId);
                [$sectionId, $activityId] = [$facts->sectionOf($activityId), null];
            }
        }

        return array_values(array_filter($trees));
    }

    /**
     * Every eye that matters must be open.
     *
     * @param  array<string, mixed>  $tree
     */
    private static function isShown(array $tree, Facts $facts): bool
    {
        return Conditions::eachHasAnEye($tree)
            ? collect($tree['conditions'])->every(fn (array $condition) => $condition['show'] || Conditions::holds($condition, $facts, ! $tree['must']))
            : $tree['show'];
    }

    /**
     * What is missing, or for staff everything that is asked.
     *
     * @param  array<string, mixed>  $tree
     * @return list<string>
     */
    private static function unmet(array $tree, Facts $facts, bool $staff): array
    {
        if (! Conditions::eachHasAnEye($tree)) {
            return [Conditions::text($tree, $facts, $staff)];
        }

        return collect($tree['conditions'])
            ->reject(fn (array $condition) => ! $staff && Conditions::holds($condition, $facts, ! $tree['must']))
            ->map(fn (array $condition) => Conditions::text($condition, $facts, $staff, ! $tree['must']))
            ->values()->all();
    }
}
