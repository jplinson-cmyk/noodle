<?php

namespace App\Livewire\Reports;

use App\Audit\Audit;
use App\Completion\Completion;
use App\Content\Contents;
use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Assignment;
use App\Models\Enrolment;
use App\Models\Feedback;
use App\Models\Grade;
use App\Models\Section;
use App\People\Download;
use App\People\ParticipantQuery;
use App\Support\LocalTime;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Url;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** One row for each student, one column for each activity with completion conditions. */
class ActivityCompletionReport extends Report
{
    protected const TITLE = 'Activity completion';

    #[Url]
    public string $section = '';

    #[Url]
    public string $first = '';

    #[Url]
    public string $last = '';

    /** Staff can say someone is done, or not done, whatever the activity asks for. */
    public function override(int $activityId, int $userId): void
    {
        $activity = $this->activities()->firstWhere('id', $activityId) ?? abort(404);
        $student = $this->students()->where('user_id', $userId)->firstOrFail()->user;
        abort_unless(Groups::reaches(Auth::user(), $student, $activity), 404);

        $row = ActivityCompletion::where('activity_id', $activity->id)->where('user_id', $student->id);

        if ($done = $row->exists()) {
            $row->update(['set_by' => null]); // only staff may take back what staff set
            Completion::forget($activity, $student);
        } else {
            Completion::record($activity, $student, $activity->completion_rule->value);
            $row->update(['set_by' => Auth::id()]);
        }

        Audit::log('completion.changed', $activity, $this->course, ['student_id' => $student->id, 'done' => ! $done]);
    }

    public function download(string $format): StreamedResponse
    {
        abort_unless(in_array($format, ['csv', 'xlsx'], true), 422);
        Download::start('activity_completion.downloaded', $this->course, $this->course);

        $activities = $this->activities();
        $students = $this->students()->get();
        $cells = $this->cells($activities, $students);

        return Download::table($format, $this->course->code.' activity completion', [
            __('Name'), __('Email'), ...$activities->pluck('title'),
        ], $students->map(fn (Enrolment $student) => [
            $student->user->name,
            $student->user->email,
            ...$activities->map(fn (Activity $activity) => match (true) {
                isset($cells['done'][$student->user_id][$activity->id]) => LocalTime::display($cells['done'][$student->user_id][$activity->id]->completed_at) ?? __('Done'),
                isset($cells['failed'][$student->user_id][$activity->id]) => __('Did not pass'),
                default => '',
            }),
        ]));
    }

    public function render(): View
    {
        $activities = $this->activities();
        $students = $this->students()->paginate(self::PER_PAGE);

        return $this->page('livewire.reports.activity-completion-report', [
            'activities' => $activities,
            'students' => $students,
            'sections' => $this->sections(),
            ...$this->cells($activities, $students->getCollection()),
        ]);
    }

    /** @return Builder<Enrolment> */
    private function students(): Builder
    {
        return $this->people(CourseRole::Student)->when($this->first !== '' || $this->last !== '', fn (Builder $query) => $query
            ->whereIn('user_id', ParticipantQuery::byInitials($this->course, $this->first, $this->last)));
    }

    /** @return Collection<int, Section> in the order of the course page */
    private function sections(): Collection
    {
        return once(fn () => Contents::for($this->course, Auth::user()));
    }

    /** @return Collection<int, Activity> */
    private function activities(): Collection
    {
        if (! $this->course->tracksCompletion()) {
            return collect();
        }

        return $this->sections()
            ->when($this->section !== '', fn (Collection $sections) => $sections->where('id', (int) $this->section))
            ->flatMap(fn (Section $section) => $section->activities->flatMap(fn (Activity $activity) => [$activity, ...($activity->subsection->activities ?? [])]))
            ->filter(fn (Activity $activity) => $activity->completion_rule !== CompletionRule::None)
            ->values();
    }

    /**
     * @param  Collection<int, Activity>  $activities
     * @param  Collection<int, Enrolment>  $students
     * @return array{done: array<int, array<int, ActivityCompletion>>, failed: array<int, array<int, true>>} by person, then activity
     */
    private function cells(Collection $activities, Collection $students): array
    {
        $done = $failed = [];
        // While names are hidden for marking, the time work came in would tell whose it is. So it would for an anonymous answer.
        $nameless = Assignment::whereIn('activity_id', $activities->pluck('id'))->get()->filter->hidesNames()->pluck('activity_id')
            ->concat(Feedback::whereIn('activity_id', $activities->pluck('id'))->where('is_anonymous', true)->pluck('activity_id'));

        foreach (ActivityCompletion::whereIn('activity_id', $activities->pluck('id'))->whereIn('user_id', $students->pluck('user_id'))->get() as $row) {
            $done[$row->user_id][$row->activity_id] = $nameless->contains($row->activity_id) ? $row->fill(['completed_at' => null]) : $row;
        }

        // Marked, but below the pass mark.
        Grade::query()->whereIn('user_id', $students->pluck('user_id'))->whereNotNull('grades.points')
            ->join('grade_items', 'grade_items.id', '=', 'grades.grade_item_id')
            ->whereIn('grade_items.activity_id', $activities->where('completion_rule', CompletionRule::Passed)->pluck('id'))
            ->whereColumn('grades.points', '<', 'grade_items.pass_points')
            ->toBase()->get(['grades.user_id', 'grade_items.activity_id'])
            ->each(function (object $row) use (&$failed): void {
                $failed[$row->user_id][$row->activity_id] = true;
            });

        return ['done' => $done, 'failed' => $failed];
    }
}
