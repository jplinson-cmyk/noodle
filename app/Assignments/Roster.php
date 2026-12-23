<?php

namespace App\Assignments;

use App\Enums\CourseRole;
use App\Enums\SubmissionStatus;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Group;
use App\Models\Submission;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * The students of an assignment this person may mark, with their newest work and marks, in the order staff see.
 * shortcut: loads the whole course without the texts and sorts in PHP; move filters to SQL for courses above about 5,000 students.
 */
final class Roster
{
    /**
     * @param  bool  $active  false adds students whose enrolment ended or is suspended, so their work can still be read
     * @return Collection<string, Row> by row key
     */
    public static function for(Activity $activity, User $viewer, ?int $groupId = null, bool $active = true): Collection
    {
        $assignment = $activity->assignment;
        $students = $active ? GradeBook::students($activity->course) : User::query()
            ->whereHas('enrolments', fn (Builder $enrolment) => $enrolment->where('course_id', $activity->course_id)->where('role', CourseRole::Student))
            ->orderBy('name')->orderBy('id');
        $students = Groups::limit($students, $viewer, $activity, $groupId, 'users.id')->get();
        $ids = $students->modelKeys();

        $teams = $assignment->team_submission || Groups::mode($activity) !== 'none' ? self::teams($activity, $ids) : collect();

        // Somebody in two groups is listed with the one this viewer may see.
        if (($visible = Groups::visibleTo($viewer, $activity)) !== null) {
            $teams = $teams->map(fn (Collection $groups) => $groups->intersect($visible));
        }

        $versions = Submission::query()
            ->where('activity_id', $activity->id)
            ->select(['id', 'activity_id', 'user_id', 'group_id', 'number', 'status', 'submitted_at', 'modified_at', 'extended_until', 'locked',
                'workflow_state', 'marker_id', 'held_points', 'held_feedback', 'held_by', 'updated_at'])
            ->orderByDesc('number')->get()
            ->each->setRelation('activity', $activity);
        $byUser = $versions->whereNull('group_id')->groupBy('user_id');
        $byGroup = $versions->whereNotNull('group_id')->groupBy('group_id');

        $own = $students->mapWithKeys(function (User $student) use ($assignment, $teams, $byUser, $byGroup) {
            $team = $assignment->team_submission ? $teams->get($student->id)?->first() : null;

            return [$student->id => $team ? $byGroup->get($team->id, collect()) : $byUser->get($student->id, collect())];
        });

        $dates = Dates::forMany($activity, $ids, $own->map->first());
        $grades = GradeBook::itemFor($activity)->grades()->whereIn('user_id', $ids)->get()->keyBy('user_id');
        $numbers = $assignment->hidesNames() ? Participants::numbers($activity, collect($ids)) : null;

        $rows = $students->mapWithKeys(function (User $student) use ($own, $dates, $grades, $numbers, $teams) {
            $mine = $own->get($student->id);
            $sent = $mine->firstWhere('status', '!=', SubmissionStatus::Draft);
            $key = (string) ($numbers?->get($student->id) ?? $student->id);

            return [$key => new Row(
                key: $key,
                name: $numbers ? __('Participant :number', ['number' => $key]) : $student->name,
                student: $student,
                group: $numbers ? null : $teams->get($student->id)?->first(),
                current: $mine->first(),
                sent: $sent,
                grade: $grades->get($student->id),
                dates: $dates->get($student->id),
            )];
        });

        // Sorted by number, so the order gives nobody away.
        return $numbers ? $rows->sortBy(fn (Row $row) => (int) $row->key) : $rows;
    }

    /**
     * Each student's groups in this activity.
     *
     * @param  list<int>  $userIds
     * @return Collection<int, Collection<int, Group>> by user id
     */
    public static function teams(Activity $activity, array $userIds): Collection
    {
        $groups = Groups::in($activity)->keyBy('id');

        return DB::table('group_members')->whereIn('group_id', $groups->keys())->whereIn('user_id', $userIds)->get()
            ->groupBy('user_id')
            ->map(fn (Collection $rows) => $groups->only($rows->pluck('group_id')->all())->values());
    }
}
