<?php

namespace App\Livewire\Calendar;

use App\Models\CalendarEvent;
use App\Models\Course;
use App\Models\Group;
use App\Models\User;
use App\Personal\Events;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Attributes\On;
use Livewire\Component;

/** The New event window. Pages place it once and open it by sending new-event, edit-event or delete-event. */
class EventForm extends Component
{
    /** The event being edited or deleted; null means a new one. */
    #[Locked]
    public ?int $eventId = null;

    #[Locked]
    public bool $repeats = false;

    public string $title = '';

    public ?string $starts_at = null;

    public string $type = 'user';

    public string $course_id = '';

    public string $group_id = '';

    public ?string $description = '';

    public ?string $location = '';

    /** none, until or minutes */
    public string $duration = 'none';

    public ?string $ends_at = null;

    public ?string $minutes = '60';

    public bool $repeat = false;

    public ?string $weeks = '2';

    /** For a repeated event: also change the others. */
    public bool $whole_series = false;

    #[On('new-event')]
    public function open(?string $date = null): void
    {
        $this->resetValidation();
        $this->reset();

        $now = Entries::local(now(), Auth::user());
        $day = $date !== null && preg_match('/^20\d\d-\d\d-\d\d$/', $date) && strtotime($date) ? $date : $now->toDateString();
        $this->starts_at = $day.'T'.$now->addHour()->format('H').':00';
        $this->ends_at = $this->starts_at;

        Flux::modal('event-form')->show();
    }

    #[On('edit-event')]
    public function edit(int $id): void
    {
        $event = $this->event($id, 'update');

        $this->resetValidation();
        $this->reset();
        $this->fill([
            'eventId' => $event->id,
            'repeats' => $event->series !== null,
            'title' => $event->title,
            'starts_at' => LocalTime::forInput($event->starts_at),
            'type' => $event->type,
            'course_id' => (string) $event->course_id,
            'group_id' => (string) $event->group_id,
            'description' => (string) $event->description,
            'location' => (string) $event->location,
            'duration' => $event->ends_at ? 'until' : 'none',
            'ends_at' => LocalTime::forInput($event->ends_at ?? $event->starts_at),
        ]);

        Flux::modal('event-form')->show();
    }

    #[On('delete-event')]
    public function confirmDelete(int $id): void
    {
        $event = $this->event($id, 'delete');

        $this->reset();
        $this->eventId = $event->id;
        $this->title = $event->title;
        $this->repeats = $event->series !== null;

        Flux::modal('event-delete')->show();
    }

    public function save(): void
    {
        $event = $this->eventId === null ? null : $this->event($this->eventId, 'update');
        $user = Auth::user();

        $valid = $this->validate([
            'title' => ['required', 'string', 'max:200'],
            'starts_at' => ['required', 'date_format:Y-m-d\TH:i', 'after:1999-12-31', 'before:2100-01-01'],
            'type' => ['required', Rule::in(array_keys(Entries::TYPES))],
            'course_id' => [Rule::requiredIf($this->type === 'course'), 'nullable', 'integer'],
            'group_id' => [Rule::requiredIf($this->type === 'group'), 'nullable', 'integer'],
            'description' => ['nullable', 'string', 'max:5000'],
            'location' => ['nullable', 'string', 'max:200'],
            'duration' => ['required', Rule::in(['none', 'until', 'minutes'])],
            'ends_at' => ['exclude_unless:duration,until', 'required', 'date_format:Y-m-d\TH:i', 'after:starts_at', 'before:2100-01-01'],
            'minutes' => ['exclude_unless:duration,minutes', 'required', 'integer', 'between:1,10080'],
            'repeat' => ['boolean'],
            'weeks' => ['exclude_unless:repeat,true', 'required', 'integer', 'between:2,52'],
            'whole_series' => ['boolean'],
        ], ['ends_at.after' => __('The event must end after it starts.')], [
            'starts_at' => __('date'), 'ends_at' => __('end date'), 'course_id' => __('course'), 'group_id' => __('group'), 'weeks' => __('number of weeks'),
        ]);

        // The kind of an event is fixed once it exists, so nobody can turn a private note into a course event by accident.
        $type = $event->type ?? $valid['type'];
        $group = $type === 'group' ? ($event?->group ?? Group::find($valid['group_id'])) : null;
        $course = $type === 'course' ? ($event?->course ?? Course::find($valid['course_id'])) : $group?->course;
        Gate::authorize('create', [CalendarEvent::class, $type, $course, $group]);

        $starts = LocalTime::toUtc($valid['starts_at'], $user);
        $values = [
            'type' => $type,
            'course_id' => $course?->id,
            'group_id' => $group?->id,
            'title' => $valid['title'],
            'description' => $valid['description'] ?: null,
            'location' => $valid['location'] ?: null,
            'starts_at' => $starts,
            'ends_at' => match ($valid['duration']) {
                'until' => LocalTime::toUtc($valid['ends_at'], $user),
                'minutes' => $starts->addMinutes((int) $valid['minutes']),
                default => null,
            },
        ];

        $event
            ? Events::update($event, $values, $valid['whole_series'], $user)
            : Events::create($user, $values, $valid['repeat'] ? (int) $valid['weeks'] : 1);

        Flux::modal('event-form')->close();
        Flux::toast(variant: 'success', text: __('Event saved.'));
        $this->dispatch('calendar-changed');
    }

    public function delete(): void
    {
        abort_if($this->eventId === null, 404);
        Events::delete($this->event($this->eventId, 'delete'), $this->whole_series);

        $this->reset();
        Flux::modal('event-delete')->close();
        Flux::toast(text: __('Event deleted.'));
        $this->dispatch('calendar-changed');
    }

    public function render(): View
    {
        $user = Auth::user();

        $groups = $this->groups($user);

        return view('livewire.calendar.event-form', [
            'groups' => $groups,
            'types' => ['user' => __('User')] + ($groups->isNotEmpty() ? ['group' => __('Group')] : [])
                + ($this->courses($user)->isNotEmpty() ? ['course' => __('Course')] : [])
                + ($user->managesSite() ? ['site' => __('Site')] : []),
            'courses' => $this->courses($user),
        ]);
    }

    private function event(int $id, string $ability): CalendarEvent
    {
        $event = CalendarEvent::with(['course', 'group'])->findOrFail($id);
        Gate::authorize($ability, $event);

        return $event;
    }

    /**
     * Courses this person may add events to.
     * shortcut: site staff get every course in one list; add a search box when there are hundreds.
     *
     * @return Collection<int, string> title by id
     */
    private function courses(User $user): Collection
    {
        return once(fn () => Course::query()
            ->when(! $user->managesSite(), fn ($query) => $query->whereIn('id', $user->enrolments->filter->isCurrent()->pluck('course_id')))
            ->orderBy('title')
            ->get()
            ->filter(fn (Course $course) => $user->canMark($course))
            ->pluck('title', 'id'));
    }

    /** @return Collection<int, string> groups this person may add events to, as "Course: Group" by id */
    private function groups(User $user): Collection
    {
        return once(fn () => Group::whereIn('course_id', $this->courses($user)->keys())->with('course')->orderBy('name')->get()
            ->filter(fn (Group $group) => $user->can('create', [CalendarEvent::class, 'group', $group->course, $group]))
            ->mapWithKeys(fn (Group $group) => [$group->id => "{$group->course->title}: {$group->name}"])->sort());
    }
}
