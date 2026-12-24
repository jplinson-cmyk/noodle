<?php

namespace Addons\Studytime\Livewire;

use Addons\Studytime\StudyTime;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Livewire\Component;

/** The signed-in person's own time, and nobody else's. */
class Mine extends Component
{
    public function render(): View
    {
        $days = StudyTime::lately(Auth::user(), 7 * 12);

        return view('studytime::livewire.mine', [
            'week' => $days->take(7),
            'weeks' => $days->chunk(7)->map(fn (Collection $week) => [
                'label' => $week->last()['date']->translatedFormat('j M').' – '.$week->first()['date']->translatedFormat('j M'),
                'minutes' => $week->sum('minutes'),
            ]),
            'courses' => StudyTime::byCourse(Auth::user()),
        ])->title(__('Study time'));
    }
}
