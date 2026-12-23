<?php

namespace App\Livewire\Lti;

use App\Lti\Launch;
use App\Models\Activity;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The tool in a frame, or a button that opens it. */
class ToolView extends Component
{
    #[Locked]
    public Activity $activity;

    public function render(): View
    {
        Gate::authorize('view', $this->activity);
        $tool = Launch::tool($this->activity);

        return view('livewire.lti.tool-view', [
            'tool' => $tool,
            'container' => $tool ? Launch::container($this->activity, $tool) : null,
        ]);
    }
}
