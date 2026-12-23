<?php

namespace App\Livewire\Grades;

use App\Grades\GradeBook;
use App\Grades\GradeTree;
use App\Models\Course;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Title;
use Livewire\Component;

/** The signed-in person's own courses, so every row still asks the course policy. */
#[Title('Grades')]
class Overview extends Component
{
    public function render(): View
    {
        $user = Auth::user();
        $courses = Course::whereIn('id', $user->enrolments()->active()->select('course_id'))
            ->orderBy('title')->get();

        $studying = $courses->filter(fn (Course $course) => $user->can('viewOwnGradebook', $course));
        $items = GradeBook::listedFor($studying, $user);

        return view('livewire.grades.overview', [
            'studying' => $studying,
            'totals' => $items->map(fn ($own) => GradeBook::showsTotals($own->first()->course, Auth::user()) ? GradeBook::summarise($own, GradeBook::ownGrades($own)) : GradeTree::NO_TOTALS),
            'marking' => $courses->filter(fn (Course $course) => $user->can('viewGradebook', $course)),
        ]);
    }
}
