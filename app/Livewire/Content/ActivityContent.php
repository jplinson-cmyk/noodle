<?php

namespace App\Livewire\Content;

use App\Models\Activity;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** What a page, link or file shows on the activity page. */
class ActivityContent extends Component
{
    #[Locked]
    public Activity $activity;

    public function render(): View
    {
        Gate::authorize('view', $this->activity);

        return view("livewire.content.types.{$this->activity->type}");
    }
}
