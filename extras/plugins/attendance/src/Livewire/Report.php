<?php

namespace Addons\Attendance\Livewire;

use Addons\Attendance\Attendance;
use Addons\Attendance\Models\Mark;
use Addons\Attendance\Models\Session;
use Addons\Attendance\Models\Sheet;
use Addons\Attendance\Status;
use App\Grades\GradeBook;
use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Models\User;
use App\People\Download;
use App\Support\LocalTime;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** All students by all sessions. */
class Report extends Component
{
    use PicksGroup, WithPagination;

    #[Locked]
    public Activity $activity;

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'attendance', 404);
    }

    /** Also before every action. */
    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
    }

    /** Everyone in the chosen group, not only this page. */
    public function download(string $format): StreamedResponse
    {
        abort_unless(in_array($format, ['csv', 'xlsx'], true), 422);
        Download::start('attendance.report.downloaded', $this->activity, $this->activity->course);

        $students = $this->students()->get(['users.id', 'users.name', 'users.email']);
        $sessions = $this->sessions();
        [$marks, $percents] = $this->marks($students->modelKeys(), $sessions);

        return Download::table($format, "{$this->activity->title} attendance", [
            __('Name'), __('Email'), __('Percentage'),
            ...$sessions->map(fn (Session $session) => LocalTime::display($session->starts_at).($session->group ? " ({$session->group->name})" : '')),
        ], $students->map(fn (User $student) => [
            $student->name, $student->email, $percents[$student->id] ?? null,
            ...$sessions->map(fn (Session $session) => isset($marks[$student->id][$session->id]) ? Status::from($marks[$student->id][$session->id])->label() : null),
        ]));
    }

    public function render(): View
    {
        $students = $this->students()->paginate(50);
        $sessions = $this->sessions();
        [$marks, $percents] = $this->marks($students->modelKeys(), $sessions);

        return view('attendance::livewire.report', compact('students', 'sessions', 'marks', 'percents'))
            ->title(__('Report: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity, 'wide' => true]);
    }

    /** @return Builder<User> */
    private function students(): Builder
    {
        return $this->limitToGroup(GradeBook::students($this->activity->course), $this->activity, 'users.id');
    }

    /**
     * Those that have begun or have a register, of everyone and of the chosen group.
     *
     * @return Collection<int, Session>
     */
    private function sessions(): Collection
    {
        return Attendance::sessions($this->activity, Auth::user())->with('group')
            ->where(fn (Builder $either) => $either->where('starts_at', '<=', now())->orWhereNotNull('taken_at'))
            ->when($this->chosenGroup($this->activity), fn (Builder $query, int $group) => $query
                ->where(fn (Builder $either) => $either->whereNull('group_id')->orWhere('group_id', $group)))
            ->orderBy('starts_at')->orderBy('id')->get();
    }

    /**
     * @param  list<int>  $students  ids
     * @param  Collection<int, Session>  $sessions
     * @return array{array<int, array<int, string>>, array<int, ?float>} marks by student and session, and percentages by student
     */
    private function marks(array $students, Collection $sessions): array
    {
        $marks = [];

        foreach (Mark::whereIn('attendance_session_id', $sessions->modelKeys())->whereIn('user_id', $students)->toBase()->get(['user_id', 'attendance_session_id', 'status']) as $mark) {
            $marks[$mark->user_id][$mark->attendance_session_id] = $mark->status;
        }

        return [$marks, array_map(Sheet::of($this->activity)->percent(...), Attendance::counts($this->activity, $students))];
    }
}
