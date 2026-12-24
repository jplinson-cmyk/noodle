<?php

namespace Addons\Studytime\Livewire;

use Addons\Studytime\StudyTime;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Component;

/** The dashboard block. */
class Week extends Component
{
    public function render(): View
    {
        return view('studytime::livewire.week', ['week' => StudyTime::lately(Auth::user(), 7)]);
    }
}
