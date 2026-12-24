<?php

namespace App\Livewire\Content;

use App\Activities\ActivityTypes;
use App\Activities\MissingType;
use App\Models\Activity;
use App\Support\LocalTime;
use Illuminate\Support\Facades\Gate;

class EditActivity extends ActivityForm
{
    public function mount(Activity $activity): void
    {
        $this->activity = $activity;
        $this->authorizeSave();

        $this->course = $activity->course;

        // Without its add-on there is no form. The page of the activity says why.
        if (ActivityTypes::for($activity) instanceof MissingType) {
            $this->redirectRoute('activities.show', $activity);

            return;
        }

        $this->type = $activity->type;
        $this->section_id = $activity->section_id;
        // Empty, so that a name made from the text follows the text.
        $this->title = $this->namesItself() && $activity->title === $this->nameFrom($activity->intro) ? '' : $activity->title;
        $this->intro = $activity->intro;
        $this->show_description = $activity->show_description;
        $this->is_visible = $activity->is_visible;
        $this->group_mode = $activity->group_mode ?? 'none';
        $this->grouping_id = $activity->grouping_id ?? '';
        $this->fillAvailability($activity);
        $this->opens_at = LocalTime::forInput($activity->opens_at);
        $this->due_at = LocalTime::forInput($activity->due_at);
        $this->closes_at = LocalTime::forInput($activity->closes_at);
        $this->completion_rule = $activity->completion_rule->value;
        $this->expected_completion_at = LocalTime::forInput($activity->expected_completion_at);
        $this->settings = $this->activityType()->load($activity) + $this->activityType()->defaults();
    }

    protected function authorizeSave(): void
    {
        Gate::authorize('update', $this->activity);
    }
}
