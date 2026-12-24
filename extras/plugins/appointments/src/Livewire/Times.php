<?php

namespace Addons\Appointments\Livewire;

use Addons\Appointments\Models\Slot;
use Addons\Appointments\Slots;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Calendar\Entries;
use App\Models\Activity;
use App\Models\Enrolment;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** The times staff offer. A teacher looks after all of them, an assistant only after their own. */
class Times extends Component
{
    use WithPagination;

    #[Locked]
    public Activity $activity;

    /** The time in the form; null while adding. */
    #[Locked]
    public ?int $editing = null;

    /** Somebody was given two times at the same moment. That is allowed, but they should know. */
    #[Locked]
    public string $warning = '';

    public string $startsAt = '';

    public string $minutes = '15';

    /** A row of times instead of one, until this o'clock on the same day. */
    public bool $row = false;

    public string $until = '';

    public string $pause = '0';

    public string $places = '1';

    public string $place = '';

    public string $note = '';

    /** The id of the member of staff they meet. */
    public string $host = '';

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
        abort_unless(Auth::user()->canMark($this->activity->course), 403);
    }

    public function add(): void
    {
        $this->clearForm();
        Flux::modal('appointments-time')->show();
    }

    public function edit(int $id): void
    {
        $slot = $this->slot($id);

        $this->clearForm();
        $this->editing = $slot->id;
        $this->startsAt = (string) LocalTime::forInput($slot->starts_at);
        $this->minutes = (string) $slot->minutes;
        $this->places = (string) $slot->places;
        $this->place = (string) $slot->place;
        $this->note = (string) $slot->note;
        $this->host = (string) $slot->host_id;

        Flux::modal('appointments-time')->show();
    }

    public function save(): void
    {
        $slot = $this->editing === null ? null : $this->slot($this->editing);
        $row = $this->row && $slot === null;

        $this->validate([
            'startsAt' => ['required', 'date'],
            'minutes' => ['required', 'integer', 'between:5,'.Slots::LONGEST],
            'until' => $row ? ['required', 'date_format:H:i'] : [],
            'pause' => $row ? ['required', 'integer', 'between:0,'.Slots::LONGEST] : [],
            'places' => ['required', 'integer', 'between:1,200'],
            'place' => ['nullable', 'string', 'max:300'],
            'note' => ['nullable', 'string', 'max:500'],
            'host' => ['required', Rule::in($this->hosts($slot)->keys())],
        ], attributes: [
            'startsAt' => __('start'), 'minutes' => __('length'), 'until' => __('end'), 'pause' => __('pause'),
            'places' => __('places'), 'place' => __('place'), 'note' => __('note'), 'host' => __('member of staff'),
        ]);

        $starts = $this->starts($row);
        $values = [
            'host_id' => (int) $this->host,
            'minutes' => (int) $this->minutes,
            'places' => (int) $this->places,
            'place' => blank($this->place) ? null : trim($this->place),
            'note' => blank($this->note) ? null : trim($this->note),
        ];

        $double = Slots::overlaps($values['host_id'], $starts, $values['minutes'], $slot?->id);
        $slot === null ? Slots::add($this->activity, $starts, $values) : Slots::change($slot, [...$values, 'starts_at' => $starts[0]]);

        // Without the course, because the other time can be in one this person knows nothing about.
        $this->warning = $double ? __('Saved, but :name has another appointment at the same time. Check whether that is right.', ['name' => $this->hosts($slot)->get($values['host_id'])]) : '';

        Flux::modal('appointments-time')->close();
        Flux::toast(variant: 'success', text: $slot === null ? trans_choice(':count time added.|:count times added.', count($starts)) : __('Time saved.'));
        $this->clearForm();
    }

    public function delete(int $id): void
    {
        Slots::delete($this->slot($id));

        $this->warning = '';
        Flux::toast(variant: 'success', text: __('Time deleted.'));
    }

    public function render(): View
    {
        $user = Auth::user();
        $today = LocalTime::toUtc(Entries::local(now(), $user)->toDateString(), $user);

        $slots = $this->slots()->where('starts_at', '>=', $today)
            ->with(['host:id,name', 'bookings' => function (HasMany $bookings) use ($user): void {
                Groups::limit($bookings->getQuery(), $user, $this->activity)->with('user:id,name');
                $bookings->limit(5); // on the relation, so that it counts for each time and not for all together
            }])
            ->withCount('bookings')->orderBy('starts_at')->orderBy('id')->paginate(50, pageName: 'offered');

        return view('appointments::livewire.times', [
            'user' => $user,
            'teacher' => $user->canTeach($this->activity->course),
            'offered' => $slots, // Livewire has a $slots of its own in a view
            'days' => $slots->getCollection()->groupBy(fn (Slot $slot) => Entries::local($slot->starts_at, $user)->toDateString()),
            'current' => $current = $this->editing === null ? null : $this->slots()->withCount('bookings')->find($this->editing),
            'hosts' => $this->hosts($current),
        ]);
    }

    /** @throws ValidationException when a colleague deleted it while this page was open */
    private function slot(int $id): Slot
    {
        return $this->slots()->find($id) ?? (Slot::whereKey($id)->exists() ? abort(404) : throw Slots::gone());
    }

    /** @return Builder<Slot> */
    private function slots(): Builder
    {
        return Slot::of($this->activity, Auth::user());
    }

    /**
     * Who a time can be with. The one it is with now stays a choice, also after they left the course.
     *
     * @return Collection<int, string> names by id
     */
    private function hosts(?Slot $slot): Collection
    {
        $user = Auth::user();
        $staff = $user->canTeach($this->activity->course) ? $this->activity->course->users()
            ->wherePivotIn('role', [CourseRole::Teacher->value, CourseRole::Assistant->value])
            ->where(fn (Builder $query) => Enrolment::whereCurrent($query))
            ->whereNull('users.suspended_at')->pluck('users.name', 'users.id')->all() : [];

        return collect([$user->id => $user->name] + ($slot ? [$slot->host_id => $slot->host->name] : []) + $staff)->sort(SORT_NATURAL | SORT_FLAG_CASE);
    }

    /**
     * What the form asks for, in UTC. It is typed in the time zone of whoever adds it.
     *
     * @return non-empty-list<CarbonInterface>
     */
    private function starts(bool $row): array
    {
        $first = LocalTime::toUtc($this->startsAt);

        if ($first->isPast()) {
            throw ValidationException::withMessages(['startsAt' => __('Choose a moment in the future.')]);
        }

        if (! $row) {
            return [$first];
        }

        $until = LocalTime::toUtc(Date::parse($this->startsAt)->setTimeFromTimeString($this->until)->format('Y-m-d\TH:i'));
        $starts = Slots::row($first, $until, (int) $this->minutes, (int) $this->pause);

        if ($starts === [] || count($starts) > Slots::MOST) {
            throw ValidationException::withMessages(['until' => $starts === []
                ? __('Not even one time fits before this end.')
                : __('This makes more than :count times. Choose an earlier end or longer times.', ['count' => Slots::MOST])]);
        }

        return $starts;
    }

    private function clearForm(): void
    {
        $this->reset('editing', 'startsAt', 'minutes', 'row', 'until', 'pause', 'places', 'place', 'note');
        $this->host = (string) Auth::id();
        $this->resetErrorBag();
    }
}
