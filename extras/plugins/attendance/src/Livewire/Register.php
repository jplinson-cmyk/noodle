<?php

namespace Addons\Attendance\Livewire;

use Addons\Attendance\Attendance;
use Addons\Attendance\Models\Mark;
use Addons\Attendance\Models\Session;
use Addons\Attendance\Status;
use App\Groups\PicksGroup;
use App\Models\User;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** The register of one session. Every choice is saved at once. */
class Register extends Component
{
    use PicksGroup, WithPagination;

    #[Locked]
    public Session $session;

    /** @var array<int|string, string> mark by student id, of the students on this page; empty without one */
    public array $marks = [];

    /** @var array<int|string, string|null> by student id */
    public array $notes = [];

    /** @var array<int|string, mixed> choices that came along with another one, whose own call is still on its way */
    private array $coming = [];

    /** How long a new code works. */
    public string|int|null $minutes = 10;

    /** Also before every action. */
    public function booted(): void
    {
        $activity = $this->session->activity ?? abort(404);
        Gate::authorize('view', $activity);
        abort_unless(Attendance::sessions($activity, Auth::user())->whereKey($this->session->id)->exists(), 404);
        Gate::authorize('viewReports', $activity->course);
    }

    public function updatedMarks(mixed $mark, string|int|null $studentId): void
    {
        $this->coming[$studentId] = $mark;
    }

    public function mark(int $studentId, string $status): void
    {
        Attendance::mark($this->session, $this->everyone()->whereKey($studentId), Status::tryFrom($status) ?? abort(422), Auth::user()) ?: abort(404);
    }

    /** Everyone the chosen group shows who has no mark yet, on every page of the list. */
    public function markRest(string $status): void
    {
        $status = Status::tryFrom($status) ?? abort(422);
        $marked = Attendance::mark($this->session, $this->shown(), $status, Auth::user(), rest: true);

        Flux::toast(variant: 'success', text: trans_choice('{0} Everybody had a mark already.|{1} One student marked: :mark.|[2,*] :count students marked: :mark.', $marked, ['mark' => $status->label()]));
    }

    public function saveNote(int $studentId): void
    {
        $student = $this->everyone()->findOrFail($studentId);
        $this->validate(["notes.{$studentId}" => ['nullable', 'string', 'max:300']], attributes: ["notes.{$studentId}" => __('note')]);

        $saved = Mark::where('attendance_session_id', $this->session->id)->where('user_id', $student->id)
            ->update(['note' => trim((string) ($this->notes[$studentId] ?? '')) ?: null]);
        abort_if($saved === 0, 404); // a note belongs to a mark
    }

    public function openCode(): void
    {
        $this->validate(['minutes' => ['required', 'integer', 'between:1,240']]);

        Attendance::openCode($this->session, (int) $this->minutes, Auth::user());
        $this->session->refresh();
    }

    public function closeCode(): void
    {
        $this->session->update(['code' => null, 'code_until' => null]);
    }

    public function render(): View
    {
        $activity = $this->session->activity;
        $students = $this->shown()->paginate(50);
        $saved = Mark::where('attendance_session_id', $this->session->id)->whereIn('user_id', $students->modelKeys())->get()->keyBy('user_id');
        $counts = Mark::where('attendance_session_id', $this->session->id)->whereIn('user_id', $this->shown()->reorder()->select('users.id'))
            ->groupBy('status')->selectRaw('status, count(*) as times')->toBase()->pluck('times', 'status');

        $this->marks = [];

        foreach ($students as $student) {
            // What somebody is choosing or typing at this moment stays.
            $this->marks[$student->id] = $this->coming[$student->id] ?? $saved->get($student->id)->status->value ?? '';
            $this->notes[$student->id] ??= (string) $saved->get($student->id)?->note;
        }

        return view('attendance::livewire.register', [
            'activity' => $activity,
            'students' => $students,
            'saved' => $saved,
            'counts' => $counts,
            'unmarked' => $students->total() - $counts->sum(),
            // After this, students cannot type a code any more.
            'closed' => $activity->closes_at?->isPast() || $activity->course->hasEnded(),
        ])->title(__('Register: :title', ['title' => $activity->title]))
            ->layoutData(['course' => $activity->course, 'activity' => $activity]);
    }

    /** @return Builder<User> also when the menu shows one group */
    private function everyone(): Builder
    {
        return Attendance::students($this->session, Auth::user());
    }

    /** @return Builder<User> those of the group in the menu */
    private function shown(): Builder
    {
        return Attendance::students($this->session, Auth::user(), $this->session->group_id === null ? $this->chosenGroup($this->session->activity) : null);
    }
}
