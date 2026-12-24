<?php

namespace Addons\Attendance\Livewire;

use Addons\Attendance\Attendance;
use Addons\Attendance\Models\Session;
use Addons\Attendance\Models\Sheet;
use Addons\Attendance\Status;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Group;
use App\People\RoleSwitch;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View as Page;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** The activity page: a student's own record, or the sessions for staff with the window to add and change them. */
class View extends Component
{
    use WithPagination;

    #[Locked]
    public Activity $activity;

    public string $code = '';

    /** The session being changed; null means a new one. */
    #[Locked]
    public ?int $sessionId = null;

    public ?string $starts_at = null;

    public string|int|null $minutes = 60;

    /** A group id, or empty for everyone. */
    public string|int|null $group_id = '';

    public ?string $note = '';

    public bool $repeats = false;

    /** @var array<int, string> 1 for Monday to 7 for Sunday */
    public array $days = [];

    public ?string $until = null;

    public function checkIn(): void
    {
        Gate::authorize('participate', $this->activity);
        abort_unless($this->mayCheckIn(), 403);
        $this->validate(['code' => ['required', 'string', 'max:20']]);

        $mark = Attendance::checkIn($this->activity, Auth::user(), $this->code);
        $this->reset('code');

        $mark->status === Status::Present
            ? Flux::toast(variant: 'success', text: __('You are marked as present.'))
            : Flux::toast(variant: 'warning', text: __('Your teacher has already marked you: :mark.', ['mark' => $mark->status->label()]));

        // The page around this shows whether the activity is done.
        $this->js('$wire.$parent?.$refresh()');
    }

    /** Without a number: a new session, one hour from now. */
    public function edit(?int $id = null): void
    {
        Gate::authorize('update', $this->activity);
        $session = $id === null ? null : $this->session($id);

        $this->resetValidation();
        $this->reset('sessionId', 'starts_at', 'minutes', 'group_id', 'note', 'repeats', 'days', 'until');
        $this->fill($session === null ? ['starts_at' => Str::substr(LocalTime::forInput(now()->addHour()), 0, 14).'00'] : [
            'sessionId' => $session->id,
            'starts_at' => LocalTime::forInput($session->starts_at),
            'minutes' => $session->minutes,
            'group_id' => (string) $session->group_id,
            'note' => (string) $session->note,
        ]);

        Flux::modal('attendance-session')->show();
    }

    /** Most series are on the weekday of the first session. */
    public function updatedRepeats(): void
    {
        if ($this->days === [] && ($first = rescue(fn () => Date::parse($this->starts_at), report: false))) {
            $this->days = [(string) $first->dayOfWeekIso];
        }
    }

    public function save(): void
    {
        Gate::authorize('update', $this->activity);
        $session = $this->sessionId === null ? null : $this->session($this->sessionId);

        $valid = $this->validate([
            'starts_at' => ['required', 'date_format:Y-m-d\TH:i', 'after:1999-12-31', 'before:2100-01-01'],
            'minutes' => ['required', 'integer', 'between:1,1440'],
            'group_id' => ['nullable', 'integer', Rule::in($this->groups($session)->modelKeys())],
            'note' => ['nullable', 'string', 'max:500'],
            'repeats' => ['boolean'],
            'days' => ['exclude_unless:repeats,true', 'required', 'array'],
            'days.*' => ['integer', 'between:1,7'],
            'until' => ['exclude_unless:repeats,true', 'required', 'date_format:Y-m-d', 'after:starts_at', 'before:2100-01-01'],
        ], ['until.after' => __('The last day must be after the first session.')], [
            'starts_at' => __('date'), 'minutes' => __('length'), 'group_id' => __('group'), 'days' => __('weekdays'), 'until' => __('last day'),
        ]);

        $values = [
            'starts_at' => $valid['starts_at'],
            'minutes' => (int) $valid['minutes'],
            'group_id' => blank($valid['group_id']) ? null : (int) $valid['group_id'],
            'note' => trim((string) $valid['note']) ?: null,
        ];

        if ($session) {
            Attendance::change($session, Auth::user(), $values);
            Flux::toast(variant: 'success', text: __('Session saved.'));
        } else {
            $added = Attendance::add($this->activity, Auth::user(), $values, array_map(intval(...), $valid['days'] ?? []), $valid['until'] ?? null);
            Flux::toast(variant: $added ? 'success' : 'warning', text: trans_choice('{0} These sessions were already there.|{1} Session added.|[2,*] :count sessions added.', $added));
        }

        Flux::modal('attendance-session')->close();
    }

    /** $known is how many marks the question named. */
    public function delete(int $id, int $known): void
    {
        Gate::authorize('update', $this->activity);

        Attendance::delete($this->session($id), $known)
            ? Flux::toast(text: __('Session deleted.'))
            : Flux::toast(variant: 'danger', text: __('Not deleted: somebody was marked in this session just now. Look at it again first.'));
    }

    public function render(): Page
    {
        Gate::authorize('view', $this->activity);

        $user = Auth::user();
        $staff = $user->canMark($this->activity->course);
        $learner = $user->learnsIn($this->activity->course);
        $counts = $learner ? Attendance::counts($this->activity, [$user->id])[$user->id] ?? [] : [];
        $today = LocalTime::toUtc(Str::before(LocalTime::forInput(now()), 'T').'T00:00');
        $own = fn ($marks) => $marks->where('user_id', $user->id);

        $sessions = fn (): Builder => Attendance::sessions($this->activity, $user)->with('group')
            ->when($staff, fn (Builder $query) => $query->withCount(['marks' => fn (Builder $marks) => Groups::limit($marks, $user, $this->activity)]), fn (Builder $query) => $query->with(['marks' => $own]));

        return view('attendance::livewire.view', [
            'staff' => $staff,
            'learner' => $learner,
            'canEdit' => $canEdit = $user->can('update', $this->activity),
            'lists' => [
                __('Today and later') => $sessions()->where('starts_at', '>=', $today)->orderBy('starts_at')->orderBy('id')->paginate(10, pageName: 'later'),
                __('Earlier') => $sessions()->where('starts_at', '<', $today)->orderByDesc('starts_at')->orderByDesc('id')->paginate(10, pageName: 'earlier'),
            ],
            'counts' => $counts,
            'percent' => Sheet::of($this->activity)->percent($counts),
            'asksCode' => $this->mayCheckIn() && $user->can('participate', $this->activity) && Attendance::sessions($this->activity, $user)
                ->whereNotNull('code')->where('code_until', '>', now())->whereDoesntHave('marks', $own)->exists(),
            'groups' => $canEdit ? $this->groups(Session::find($this->sessionId)) : [],
        ]);
    }

    /** A teacher who tries out the student role leaves no mark behind. */
    private function mayCheckIn(): bool
    {
        return RoleSwitch::current(Auth::user(), $this->activity->course) === null;
    }

    private function session(int $id): Session
    {
        return Attendance::sessions($this->activity, Auth::user())->findOrFail($id);
    }

    /**
     * The groups a session can be for, with the one it is for now.
     *
     * @return Collection<int, Group>
     */
    private function groups(?Session $session = null): Collection
    {
        $groups = Groups::in($this->activity);

        return $session?->group && ! $groups->contains($session->group) ? $groups->push($session->group) : $groups;
    }
}
