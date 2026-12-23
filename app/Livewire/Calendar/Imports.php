<?php

namespace App\Livewire\Calendar;

use App\Models\CalendarEvent;
use App\Models\CalendarSubscription;
use App\Models\Course;
use App\Personal\Subscriptions;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Title;
use Livewire\Component;
use Livewire\WithFileUploads;

/** Calendars this person brought in. Only their own are listed or changed. */
#[Title('Imported calendars')]
class Imports extends Component
{
    use WithFileUploads;

    public string $name = '';

    /** url or file */
    public string $from = 'url';

    public string $source = '';

    public $file = null;

    public string $type = 'user';

    public string $course_id = '';

    /** Minutes between updates; 0 is never. */
    public string $interval = '1440';

    public function add(): void
    {
        $valid = $this->validate([
            'name' => ['required', 'string', 'max:200'],
            'from' => ['required', Rule::in(['url', 'file'])],
            'source' => ['exclude_unless:from,url', 'required', 'string', 'max:2048', 'regex:/^(https?|webcals?):\/\//i'],
            'file' => ['exclude_unless:from,file', 'required', 'file', 'max:2048', 'extensions:ics,ical'],
            'type' => ['required', Rule::in(array_keys(Entries::TYPES))],
            'course_id' => [Rule::requiredIf($this->type === 'course'), 'nullable', 'integer'],
            'interval' => ['required', Rule::in(array_map(strval(...), array_keys($this->intervals())))],
        ], ['source.regex' => __('Use a web address that starts with https://')], ['source' => __('address'), 'course_id' => __('course')]);

        $course = $valid['type'] === 'course' ? Course::find($valid['course_id']) : null;
        Gate::authorize('create', [CalendarEvent::class, $valid['type'], $course]);
        $this->limitTries();

        Subscriptions::add(Auth::user(), [
            'name' => $valid['name'],
            'type' => $valid['type'],
            'course_id' => $course?->id,
            'url' => $valid['from'] === 'url' ? $valid['source'] : null,
            'interval_minutes' => $valid['from'] === 'url' ? (int) $valid['interval'] : 0,
        ], $valid['from'] === 'file' ? $this->file->get() : null);

        $this->reset();
        Flux::toast(variant: 'success', text: __('Calendar imported.'));
    }

    public function fetchAgain(int $id): void
    {
        $subscription = $this->own($id);
        abort_if($subscription->url === null, 422);
        Gate::authorize('create', [CalendarEvent::class, $subscription->type, $subscription->course]);
        $this->limitTries();

        Subscriptions::refresh($subscription);
        Flux::toast(variant: 'success', text: __('Calendar updated.'));
    }

    public function remove(int $id): void
    {
        Subscriptions::remove($this->own($id));
        Flux::toast(text: __('Calendar removed, with its events.'));
    }

    public function render(): View
    {
        $user = Auth::user();
        $courses = Course::whereIn('id', $user->enrolments->filter->isCurrent()->pluck('course_id'))->orderBy('title')->get()
            ->filter(fn (Course $course) => $user->canMark($course))->pluck('title', 'id');

        return view('livewire.calendar.imports', [
            'subscriptions' => CalendarSubscription::where('user_id', $user->id)->with('course')->withCount('events')->orderBy('name')->get(),
            'courses' => $courses,
            'types' => ['user' => __('User')] + ($courses->isNotEmpty() ? ['course' => __('Course')] : []) + ($user->managesSite() ? ['site' => __('Site')] : []),
            'intervals' => $this->intervals(),
        ]);
    }

    private function own(int $id): CalendarSubscription
    {
        return CalendarSubscription::where('user_id', Auth::id())->with('course')->findOrFail($id);
    }

    /** @return array<int, string> */
    private function intervals(): array
    {
        return [0 => __('Never'), 60 => __('Every hour'), 1440 => __('Every day'), 10080 => __('Every week')];
    }

    /** The site fetches the address, so nobody may use it to flood another one. */
    private function limitTries(): void
    {
        if (RateLimiter::hit('calendar-import:'.Auth::id()) > 10) {
            throw ValidationException::withMessages(['source' => __('Too many tries. Wait a minute, then try again.')]);
        }
    }
}
