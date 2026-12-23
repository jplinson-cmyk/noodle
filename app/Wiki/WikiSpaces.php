<?php

namespace App\Wiki;

use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\User;
use App\Models\WikiPage;
use App\People\RoleSwitch;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Gate;

/**
 * One activity can hold many wikis. A space names one of them: "all" for the whole class,
 * "g12" for a group or "u34" for one student.
 */
final class WikiSpaces
{
    /**
     * The spaces this person may read, the first one being where they start.
     *
     * @return array<string, string> space => name
     */
    public static function readableBy(User $user, Activity $activity): array
    {
        if ($activity->wiki?->mode === 'individual') {
            return self::individual($user, $activity);
        }

        if (Groups::mode($activity) === 'none') {
            return ['all' => __('All participants')];
        }

        $spaces = Groups::mine($user, $activity)->concat(Groups::choices($user, $activity))->unique('id')
            ->mapWithKeys(fn ($group) => ["g{$group->id}" => $group->name])->all();

        return Groups::visibleTo($user, $activity) === null
            ? $spaces + ['all' => __('All participants')]
            : $spaces;
    }

    /** Staff write in every wiki they can read. Students write in their own, while the activity is open. */
    public static function writableBy(User $user, Activity $activity, string $space): bool
    {
        if (! array_key_exists($space, self::readableBy($user, $activity))) {
            return false;
        }

        if ($user->canMark($activity->course)) {
            return true;
        }

        $own = match (true) {
            $activity->wiki?->mode === 'individual' => $space === "u{$user->id}",
            Groups::mode($activity) === 'none' => $space === 'all',
            default => Groups::mine($user, $activity)->contains(fn ($group) => $space === "g{$group->id}"),
        };

        // A teacher trying out the student role only looks.
        return $own && RoleSwitch::current($user, $activity->course) === null
            && Gate::forUser($user)->allows('participate', $activity);
    }

    /** Whether pages were written that no student can open with the group mode and grouping of now. */
    public static function hidesPages(Activity $activity): bool
    {
        if ($activity->wiki?->mode === 'individual') {
            return false;
        }

        $mode = Groups::mode($activity);
        $open = $mode === 'none' ? collect() : Groups::in($activity)->toBase()->map(fn ($group) => "g{$group->id}");

        return WikiPage::where('activity_id', $activity->id)
            ->whereNotIn('space', $mode === 'separate' ? $open : $open->push('all'))->exists();
    }

    /** @return array{group_id: ?int, user_id: ?int} */
    public static function owner(string $space): array
    {
        return [
            'group_id' => $space[0] === 'g' ? (int) substr($space, 1) : null,
            'user_id' => $space[0] === 'u' ? (int) substr($space, 1) : null,
        ];
    }

    /** @return array<string, string> */
    private static function individual(User $user, Activity $activity): array
    {
        if (! $user->canMark($activity->course)) {
            return ["u{$user->id}" => $user->name];
        }

        // People who left the course keep their place here when they wrote something.
        $people = User::query()->where(fn (Builder $either) => $either
            ->whereHas('enrolments', fn (Builder $enrolment) => $enrolment->active()
                ->where('course_id', $activity->course_id)->where('role', CourseRole::Student))
            ->orWhereIn('id', WikiPage::where('activity_id', $activity->id)->whereNotNull('user_id')->select('user_id')));

        return Groups::limit($people, $user, $activity, null, 'users.id')
            ->whereKeyNot($user->id)->orderBy('name')->orderBy('id')->get(['id', 'name'])
            ->mapWithKeys(fn (User $student) => ["u{$student->id}" => $student->name])->all();
    }
}
