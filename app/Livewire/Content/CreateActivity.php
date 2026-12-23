<?php

namespace App\Livewire\Content;

use App\Activities\ActivityTypes;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Section;
use Illuminate\Support\Facades\Gate;

class CreateActivity extends ActivityForm
{
    public function mount(Course $course, Section $section, string $type): void
    {
        $this->course = $course;
        $this->authorizeSave();

        abort_unless($section->course_id === $course->id, 404);
        abort_unless(isset(ActivityTypes::offered()[$type]), 404);

        $this->type = $type;
        $this->section_id = $section->id;
        $this->group_mode = $course->group_mode ?? 'none';
        $this->grouping_id = $course->default_grouping_id ?? '';
        $this->settings = $this->activityType()->defaults();
    }

    protected function authorizeSave(): void
    {
        Gate::authorize('create', [Activity::class, $this->course]);
    }
}
