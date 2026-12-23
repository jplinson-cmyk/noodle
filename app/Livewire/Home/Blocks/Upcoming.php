<?php

namespace App\Livewire\Home\Blocks;

use App\Livewire\Calendar\CalendarSettings;
use App\Livewire\Calendar\MonthCalendar;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\On;
use Livewire\Component;

#[On('calendar-changed')]
class Upcoming extends Component
{
    public function render(): View
    {
        $user = Auth::user()->loadMissing('enrolments');

        return view('livewire.home.blocks.upcoming', [
            'user' => $user,
            'entries' => MonthCalendar::upcoming($user, (int) CalendarSettings::get($user, 'lookahead'), hidden: CalendarSettings::get($user, 'hidden_types')),
        ]);
    }
}
