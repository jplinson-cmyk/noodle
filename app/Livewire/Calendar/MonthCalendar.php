<?php

namespace App\Livewire\Calendar;

use App\Models\User;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Date;
use Livewire\Attributes\On;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;

/** The calendar page: a month, one day, or what comes next. Bad values in the address fall back to today. */
#[Title('Calendar')]
#[On('calendar-changed')]
class MonthCalendar extends Component
{
    #[Url(except: 'month')]
    public string $view = 'month';

    /** Like 2026-12. Anything else means this month. */
    #[Url(except: '')]
    public string $month = '';

    /** Like 2026-12-23, for the day view. Anything else means today. */
    #[Url(except: '')]
    public string $day = '';

    /** Empty shows every course. */
    #[Url(except: '')]
    public string $course = '';

    /** @var list<string> event types switched off in the key */
    public array $hiddenTypes = [];

    public function mount(): void
    {
        $user = Auth::user();

        if (CalendarSettings::get($user, 'remember')) {
            $this->hiddenTypes = $this->validTypes(CalendarSettings::get($user, 'hidden_types'));
        }
    }

    public function switchType(string $type): void
    {
        abort_unless(isset(Entries::TYPES[$type]), 422);

        $this->hiddenTypes = $this->validTypes(in_array($type, $this->hiddenTypes, true)
            ? array_diff($this->hiddenTypes, [$type])
            : [...$this->hiddenTypes, $type]);

        if (CalendarSettings::get(Auth::user(), 'remember')) {
            CalendarSettings::set(Auth::user(), 'hidden_types', $this->hiddenTypes);
        }
    }

    public function render(): View
    {
        $user = Auth::user();
        $today = Entries::local(now(), $user)->startOfDay();

        return view('livewire.calendar.month-calendar', [
            'user' => $user,
            'today' => $today,
            'zone' => str(LocalTime::display(now(), $user))->afterLast(' '),
            'courses' => $user->load('enrolments.course')->enrolments->filter->isCurrent()->pluck('course')->filter()->sortBy('title'),
            ...match ($this->view) {
                'day' => $this->dayData($user, $today),
                'upcoming' => $this->upcomingData($user, $today),
                default => $this->monthData($user, $today),
            },
        ]);
    }

    /** @return array<string, mixed> */
    private function monthData(User $user, CarbonInterface $today): array
    {
        $month = preg_match('/^20\d\d-(0[1-9]|1[0-2])$/', $this->month)
            ? Date::parse($this->month.'-01')
            : $today->startOfMonth();

        // These are local days, so convert the edges before asking the database.
        $start = CalendarSettings::firstDay($user);
        $first = $month->startOfWeek($start);
        $last = $month->endOfMonth()->endOfWeek(($start + 6) % 7);

        return [
            'mode' => 'month',
            'current' => $month,
            'weeks' => collect($first->daysUntil($last))->chunk(7),
            'days' => $this->byDay($this->entries($user, $first, $last), $first, $last),
        ];
    }

    /** @return array<string, mixed> */
    private function dayData(User $user, CarbonInterface $today): array
    {
        $day = preg_match('/^(20\d\d)-(\d\d)-(\d\d)$/', $this->day, $part) && checkdate((int) $part[2], (int) $part[3], (int) $part[1])
            ? Date::parse($this->day)
            : $today;

        return ['mode' => 'day', 'current' => $day, 'entries' => $this->entries($user, $day, $day->endOfDay())];
    }

    /** @return array<string, mixed> */
    private function upcomingData(User $user, CarbonInterface $today): array
    {
        return [
            'mode' => 'upcoming',
            'current' => $today,
            'lookahead' => $days = (int) CalendarSettings::get($user, 'lookahead'),
            'days' => self::upcoming($user, $days, $this->courseId(), $this->hiddenTypes)
                ->groupBy(fn (array $entry) => $entry['local']->toDateString()),
        ];
    }

    /** The next events that still matter, as many as the person asked for. Also used by the dashboard block. */
    public static function upcoming(User $user, int $days, ?int $courseId = null, array $hidden = []): Collection
    {
        return Entries::between($user, now(), now()->addDays($days), $courseId, $hidden)
            ->where('done', false)
            ->take((int) CalendarSettings::get($user, 'max_events'));
    }

    private function entries(User $user, CarbonInterface $first, CarbonInterface $last): Collection
    {
        return Entries::between(
            $user,
            LocalTime::toUtc($first->format('Y-m-d H:i:s'), $user),
            LocalTime::toUtc($last->format('Y-m-d H:i:s'), $user),
            $this->courseId(),
            $this->hiddenTypes,
        );
    }

    /**
     * An event that lasts several days shows on each of them.
     *
     * @return Collection<string, Collection<int, array<string, mixed>>>
     */
    public static function byDay(Collection $entries, CarbonInterface $first, CarbonInterface $last): Collection
    {
        $days = [];

        foreach ($entries as $entry) {
            // An event that ends at midnight does not touch the day that begins then.
            $end = $entry['ends']?->subSecond()->min($last) ?? $entry['local'];

            for ($day = $entry['local']->startOfDay()->max($first->startOfDay()); $day <= $end || $day->isSameDay($entry['local']); $day = $day->addDay()) {
                $days[$day->toDateString()][] = $entry;
            }
        }

        ksort($days);

        return collect($days)->map(fn (array $list) => collect($list));
    }

    /** Filtering by a course the person is not in shows nothing extra: entries only ever come from their own courses. */
    private function courseId(): ?int
    {
        return ctype_digit($this->course) ? (int) $this->course : null;
    }

    /** @return list<string> */
    private function validTypes(array $types): array
    {
        return array_values(array_intersect(array_keys(Entries::TYPES), $types));
    }
}
