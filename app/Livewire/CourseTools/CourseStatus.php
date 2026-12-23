<?php

namespace App\Livewire\CourseTools;

use App\Courses\CourseCompletion;
use App\Enums\CourseRole;
use App\Models\Course;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** For the top of the course page: "Course complete", or the button a student ends the course with. Empty for anyone else. */
class CourseStatus extends Component
{
    #[Locked]
    public Course $course;

    public function complete(): void
    {
        $this->authorize('completeSelf', $this->course);

        CourseCompletion::completeSelf($this->course, Auth::user());

        Flux::toast(variant: 'success', text: __('You marked this course as complete.'));
    }

    public function render(): View
    {
        $enrolment = $this->course->tracksCompletion()
            ? $this->course->enrolments()->active()->where('user_id', Auth::id())->where('role', CourseRole::Student)->first()
            : null;

        return view('livewire.course-tools.course-status', [
            'finished' => $enrolment?->completed_at,
            'asks' => $enrolment !== null && $enrolment->self_completed_at === null && CourseCompletion::allowsSelf($this->course),
        ]);
    }
}
