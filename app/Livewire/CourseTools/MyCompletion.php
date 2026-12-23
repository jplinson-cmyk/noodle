<?php

namespace App\Livewire\CourseTools;

use App\Courses\CourseCompletion;
use App\Enums\CourseRole;
use App\Models\Course;
use App\Models\Enrolment;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** A student's own progress towards finishing the course. */
#[Title('Course completion')]
class MyCompletion extends Component
{
    #[Locked]
    public Course $course;

    public function mount(Course $course): void
    {
        $this->authorize('viewOwnCompletion', $course);

        $this->course = $course;
    }

    public function complete(): void
    {
        $this->authorize('completeSelf', $this->course);

        CourseCompletion::completeSelf($this->course, Auth::user());

        Flux::toast(variant: 'success', text: __('You marked this course as complete.'));
    }

    public function render(): View
    {
        $this->authorize('viewOwnCompletion', $this->course);

        $enrolment = $this->course->enrolments()->where('user_id', Auth::id())->where('role', CourseRole::Student)->first()
            ?? new Enrolment(['user_id' => Auth::id()]); // a teacher trying out the student role
        $conditions = CourseCompletion::conditions($this->course, collect([$enrolment]));

        return view('livewire.course-tools.my-completion', [
            'enrolment' => $enrolment,
            'labels' => $conditions['labels'],
            'met' => $conditions['met'][Auth::id()],
        ])->layoutData(['course' => $this->course]);
    }
}
