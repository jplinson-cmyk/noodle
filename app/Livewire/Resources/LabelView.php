<?php

namespace App\Livewire\Resources;

use App\Models\Activity;
use Illuminate\Support\Facades\Gate;
use Livewire\Component;

/** A text and media area has no page of its own, so its address leads to its place on the course page. */
class LabelView extends Component
{
    public function mount(Activity $activity): void
    {
        Gate::authorize('view', $activity);

        $this->redirect(route('courses.show', $activity->course_id).'#activity-'.$activity->id);
    }

    public function render(): string
    {
        return '<div></div>';
    }
}
