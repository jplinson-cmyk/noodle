<?php

namespace App\Assignments;

use App\Enums\Availability;
use App\Enums\SubmissionStatus;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\AssignmentOverride;
use App\Models\Submission;
use App\Models\User;
use App\Notifications\Assignments\AssignmentDue;
use App\Notifications\Assignments\MarkingDue;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Notifications\DatabaseNotification;

/**
 * The hourly job. Students hear once per deadline about work that is due within 24 hours and not sent yet.
 * Markers hear once when work still waits at the "Remind me to grade by" date.
 */
class DueReminders
{
    public static function send(): void
    {
        self::remindStudents();
        self::remindMarkers();
    }

    private static function remindStudents(): void
    {
        $window = [now(), now()->addDay()];

        Activity::query()
            ->visibleToStudents()
            ->where('type', 'assignment')
            ->where(fn (Builder $q) => $q
                ->whereBetween('due_at', $window)
                ->orWhereHas('submissions', fn (Builder $q) => $q->whereBetween('extended_until', $window))
                ->orWhereIn('id', AssignmentOverride::query()->whereBetween('due_at', $window)->select('activity_id')))
            ->with(['course', 'section', 'assignment'])
            ->each(function (Activity $activity) use ($window) {
                $students = GradeBook::students($activity->course)->whereNull('suspended_at')->with('enrolments')->get()->toBase()->keyBy('id');
                $work = self::currentWork($activity, $students->keys()->all());
                $dates = Dates::forMany($activity, $students->keys()->all(), collect($work));

                $students = $students
                    ->filter(fn (User $student) => ($work[$student->id] ?? null)?->status !== SubmissionStatus::Submitted
                        && ($work[$student->id] ?? null)?->status !== SubmissionStatus::Marked
                        && $dates->get($student->id)->deadline()?->betweenIncluded(...$window)
                        && $activity->availability($student) === Availability::Open)
                    ->keyBy(fn (User $student) => AssignmentDue::idFor($activity, $student, $dates->get($student->id)->deadline()));

                $told = DatabaseNotification::query()->whereKey($students->keys()->all())->pluck('id');

                foreach ($students->except($told->all()) as $student) {
                    $student->notify(new AssignmentDue($activity, $student, $dates->get($student->id)->deadline()));
                }
            });
    }

    /**
     * @param  list<int>  $studentIds
     * @return array<int, Submission> the newest version by student id, group work under every member
     */
    private static function currentWork(Activity $activity, array $studentIds): array
    {
        $teams = $activity->assignment->team_submission ? Roster::teams($activity, $studentIds) : collect();
        $work = [];

        foreach (Submission::query()->current()->where('activity_id', $activity->id)->get(['id', 'user_id', 'group_id', 'number', 'status', 'extended_until']) as $row) {
            $owners = $row->group_id === null ? [$row->user_id] : $teams->filter(fn ($groups) => $groups->contains($row->group_id))->keys();

            foreach ($owners as $id) {
                $work[$id] = $row;
            }
        }

        return $work;
    }

    private static function remindMarkers(): void
    {
        Activity::query()
            ->where('type', 'assignment')
            ->whereHas('course')
            ->whereHas('assignment', fn (Builder $q) => $q->whereBetween('remind_at', [now()->subDay(), now()]))
            ->with(['course', 'assignment'])
            ->each(function (Activity $activity) {
                if (Submissions::toMark($activity)->doesntExist()) {
                    return;
                }

                foreach (Submissions::markers($activity) as $marker) {
                    $id = MarkingDue::idFor($activity, $marker, $activity->assignment->remind_at);

                    if (DatabaseNotification::query()->whereKey($id)->doesntExist()) {
                        $marker->notify(new MarkingDue($activity, $marker, $activity->assignment->remind_at));
                    }
                }
            });
    }
}
