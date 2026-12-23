<?php

namespace App\Livewire\Home\Blocks;

use App\Livewire\Calendar\CalendarSettings;
use App\Livewire\Calendar\Entries;
use App\Livewire\Calendar\MonthCalendar;
use App\Support\LocalTime;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Date;
use Livewire\Attributes\Locked;
use Livewire\Attributes\On;
use Livewire\Component;

/** A small month. Each day links to the full calendar. */
#[On('calendar-changed')]
class Calendar extends Component
{
    /** Months from now, so there is no date to tamper with. */
    #[Locked]
    public int $offset = 0;

    public function turn(int $step): void
    {
        $this->offset = max(-120, min(120, $this->offset + ($step <=> 0)));
    }

    public function render(): View
    {
        $user = Auth::user()->loadMissing('enrolments');
        $today = Entries::local(now(), $user)->startOfDay();
        $month = $today->startOfMonth()->addMonths($this->offset);
        $start = CalendarSettings::firstDay($user);
        $last = $month->endOfMonth();
        $entries = Entries::between(
            $user,
            LocalTime::toUtc($month->format('Y-m-d H:i:s'), $user),
            LocalTime::toUtc($last->format('Y-m-d H:i:s'), $user),
            hidden: CalendarSettings::get($user, 'hidden_types'),
        );

        return view('livewire.home.blocks.calendar', [
            'today' => $today,
            'month' => $month,
            'weeks' => collect(Date::parse($month)->startOfWeek($start)->daysUntil($last->endOfWeek(($start + 6) % 7)))->chunk(7),
            'days' => MonthCalendar::byDay($entries, $month, $last),
        ]);
    }
}
