<?php

namespace App\Groups;

use App\Audit\Audit;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\Grouping;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;

/**
 * Who works with whom, and the only writer of groups and groupings. Callers authorise first.
 *
 * No groups: everyone together. Separate: people see only their own groups. Visible: people work in
 * their own group and may read the others. Teachers reach every group; an assistant in a course with
 * separate groups reaches only the groups they belong to.
 */
final class Groups
{
    public const MODES = ['none' => 'No groups', 'separate' => 'Separate groups', 'visible' => 'Visible groups'];

    public const VISIBILITIES = [
        'all' => 'Visible to everyone',
        'members' => 'Only visible to members',
        'own' => 'Only see own membership',
        'none' => 'Not visible',
    ];

    /**
     * The groups this person belongs to in this course.
     *
     * @return Collection<int, Group>
     */
    public static function of(User $user, Course $course): Collection
    {
        return $user->groups->where('course_id', $course->id)->sortBy('name', SORT_NATURAL)->values();
    }

    /** The mode in force: the course decides when it forces one. */
    public static function mode(Activity $activity): string
    {
        return ($activity->course->group_mode_forced ? $activity->course->group_mode : $activity->group_mode) ?? 'none';
    }

    /**
     * The groups this activity works with: those of its grouping, or all groups of the course.
     *
     * @return Collection<int, Group>
     */
    public static function in(Activity $activity): Collection
    {
        return Group::query()
            ->where('course_id', $activity->course_id)
            ->when($activity->grouping_id, fn (Builder $query, int $id) => $query->whereHas('groupings', fn (Builder $grouping) => $grouping->whereKey($id)))
            ->get()->sortBy('name', SORT_NATURAL)->values();
    }

    /**
     * This person's own groups in this activity.
     *
     * @return Collection<int, Group>
     */
    public static function mine(User $user, Activity $activity): Collection
    {
        $own = self::of($user, $activity->course);

        return $activity->grouping_id === null || $own->isEmpty() ? $own : $own->intersect(self::in($activity))->values();
    }

    /**
     * The groups whose work this person may see here. Null means everyone; an empty list means only their own work.
     *
     * @return Collection<int, Group>|null
     */
    public static function visibleTo(User $user, Activity $activity): ?Collection
    {
        return self::mode($activity) !== 'separate' || $user->canTeach($activity->course)
            ? null
            : self::mine($user, $activity);
    }

    /**
     * What the group menu of an activity offers this person.
     *
     * @return Collection<int, Group>
     */
    public static function choices(User $user, Activity $activity): Collection
    {
        return self::mode($activity) === 'none' ? new Collection : (self::visibleTo($user, $activity) ?? self::in($activity));
    }

    /**
     * Keep only rows of people this person may see here, and of the chosen group if any.
     *
     * @template T of Builder
     *
     * @param  T  $query
     * @param  string  $column  the column holding the person's id
     * @return T
     */
    public static function limit(Builder $query, User $viewer, Activity $activity, ?int $groupId = null, string $column = 'user_id'): Builder
    {
        $visible = self::visibleTo($viewer, $activity);

        if ($groupId !== null) {
            abort_unless(self::choices($viewer, $activity)->contains($groupId), 404);

            return $query->whereIn($column, self::memberIds([$groupId]));
        }

        return $visible === null ? $query : $query->where(fn (Builder $either) => $either
            ->whereIn($column, self::memberIds($visible->modelKeys()))
            ->orWhere($column, $viewer->id));
    }

    /** May this person see one other person's work here? Use it before opening a single submission, attempt or mark. */
    public static function reaches(User $viewer, User $student, Activity $activity): bool
    {
        $visible = self::visibleTo($viewer, $activity);

        return $visible === null || $viewer->is($student)
            || DB::table('group_members')->whereIn('group_id', $visible->modelKeys())->where('user_id', $student->id)->exists();
    }

    /**
     * What the group menu of a course report offers this person.
     *
     * @return Collection<int, Group>
     */
    public static function courseChoices(User $user, Course $course): Collection
    {
        return self::ownOnly($user, $course) ? self::of($user, $course) : $course->groups()->get()->sortBy('name', SORT_NATURAL)->values();
    }

    /**
     * limit() for a list of the whole course, such as the participants or a report. A group from elsewhere gives an empty list.
     *
     * @template T of Builder
     *
     * @param  T  $query
     * @return T
     */
    public static function limitCourse(Builder $query, User $viewer, Course $course, ?int $groupId = null, string $column = 'user_id'): Builder
    {
        $own = self::ownOnly($viewer, $course);

        if ($groupId !== null) {
            return $query->whereIn($column, self::memberIds(self::courseChoices($viewer, $course)->contains($groupId) ? [$groupId] : []));
        }

        return ! $own ? $query : $query->where(fn (Builder $either) => $either
            ->whereIn($column, self::memberIds(self::of($viewer, $course)->modelKeys()))
            ->orWhere($column, $viewer->id));
    }

    /** Separate groups in the course settings: only teachers see people outside their own groups. */
    public static function ownOnly(User $user, Course $course): bool
    {
        return $course->group_mode === 'separate' && ! $user->canTeach($course);
    }

    /**
     * The enrolments of everyone this person may know about in these courses. Unlike the participants list it always has the course staff.
     *
     * @param  \Illuminate\Support\Collection<int, Course>  $courses
     * @return Builder<Enrolment>
     */
    public static function known(User $viewer, \Illuminate\Support\Collection $courses): Builder
    {
        $limited = $courses->filter(fn (Course $course) => self::ownOnly($viewer, $course))->pluck('id');

        return Enrolment::query()->active()->whereIn('course_id', $courses->pluck('id'))->where(fn (Builder $either) => $either
            ->whereNotIn('course_id', $limited)
            ->orWhere('role', '!=', CourseRole::Student)
            ->orWhereIn('user_id', self::memberIds($viewer->groups->whereIn('course_id', $limited)->modelKeys())
                ->whereIn('group_id', Group::whereColumn('groups.course_id', 'enrolments.course_id')->select('groups.id'))));
    }

    /**
     * Which of a person's groups this viewer may read about, following each group's membership visibility.
     *
     * @param  Collection<int, Group>  $groups  groups of $person in this course
     * @return Collection<int, Group>
     */
    public static function shown(Collection $groups, User $person, User $viewer, Course $course): Collection
    {
        return $viewer->canTeach($course) ? $groups : $groups->filter(fn (Group $group) => match ($group->visibility) {
            'all' => true,
            'members' => $viewer->groups->contains($group->id),
            'own' => $viewer->is($person),
            default => false,
        })->values();
    }

    /** @param  array<string, mixed>  $values */
    public static function create(Course $course, array $values): Group
    {
        $group = Group::create([...$values, 'course_id' => $course->id]);
        Audit::log('group.created', $group, $course, ['name' => $group->name]);

        return $group;
    }

    /** @param  array<string, mixed>  $values */
    public static function update(Group $group, array $values): void
    {
        $group->update($values);
        Audit::log('group.updated', $group, $group->course, ['name' => $group->name]);
    }

    /** False when something in the course still belongs to the group. Other parts free their rows on Group::deleting. */
    public static function delete(Group $group): bool
    {
        try {
            DB::transaction(function () use ($group) {
                DB::table('group_members')->where('group_id', $group->id)->delete();
                DB::table('grouping_groups')->where('group_id', $group->id)->delete();
                $group->delete();
            });
        } catch (QueryException) {
            return false;
        }

        Audit::log('group.deleted', null, $group->course, ['name' => $group->name]);

        return true;
    }

    /**
     * People who are not in the course are skipped.
     *
     * @param  list<int>  $userIds
     */
    public static function add(Group $group, array $userIds): int
    {
        $new = Enrolment::query()
            ->where('course_id', $group->course_id)
            ->whereNull('ended_at')
            ->whereIn('user_id', $userIds)
            ->whereNotIn('user_id', DB::table('group_members')->where('group_id', $group->id)->select('user_id'))
            ->pluck('user_id');

        $added = DB::table('group_members')->insertOrIgnore($new
            ->map(fn (int $id) => ['group_id' => $group->id, 'user_id' => $id, 'added_at' => now()])->all());

        if ($added) {
            Audit::log('group.member_added', $group, $group->course, ['name' => $group->name, 'people' => $new->all()]);
        }

        return $added;
    }

    /** @param  list<int>  $userIds */
    public static function remove(Group $group, array $userIds): int
    {
        $removed = DB::table('group_members')->where('group_id', $group->id)->whereIn('user_id', $userIds)->delete();

        if ($removed) {
            Audit::log('group.member_removed', $group, $group->course, ['name' => $group->name, 'people' => array_values($userIds)]);
        }

        return $removed;
    }

    /** Someone who leaves the course leaves its groups. */
    public static function leaveAll(Course $course, User $user): void
    {
        DB::table('group_members')->where('user_id', $user->id)
            ->whereIn('group_id', Group::where('course_id', $course->id)->select('id'))->delete();
    }

    /** False when an activity or the course still uses the grouping. Its groups are kept either way. */
    public static function deleteGrouping(Grouping $grouping): bool
    {
        try {
            DB::transaction(function () use ($grouping) {
                DB::table('grouping_groups')->where('grouping_id', $grouping->id)->delete();
                $grouping->delete();
            });
        } catch (QueryException) {
            return false;
        }

        return true;
    }

    /** @param  list<int>  $groupIds */
    private static function memberIds(array $groupIds): \Illuminate\Database\Query\Builder
    {
        return DB::table('group_members')->whereIn('group_id', $groupIds)->select('user_id');
    }
}
