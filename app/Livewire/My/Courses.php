<?php

namespace App\Livewire\My;

use App\Settings\Settings;
use Illuminate\Contracts\View\View;
use Livewire\Attributes\Title;
use Livewire\Component;

/** The page around the course overview. */
#[Title('My courses')]
class Courses extends Component
{
    public function mount(): void
    {
        abort_unless(Settings::get('my_courses_enabled'), 404);
    }

    public function render(): View
    {
        return view('livewire.my.courses');
    }
}
