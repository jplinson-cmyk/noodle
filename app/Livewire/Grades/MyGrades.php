<?php

namespace App\Livewire\Grades;

use App\Grades\GradeBook;
use App\Grades\GradeTree;
use App\Models\Activity;
use App\Models\Course;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** A student's own user report. */
#[Title('My grades')]
class MyGrades extends Component
{
    #[Locked]
    public Course $course;

    public function mount(Course $course): void
    {
        $this->course = $course;
    }

    public function render(): View
    {
        $this->authorize('viewOwnGradebook', $this->course);

        $items = GradeBook::listedFor(collect([$this->course]), Auth::user())->get($this->course->id, collect());
        $tree = new GradeTree($this->course->loadMissing('gradeCategories'), $items);
        $grades = GradeBook::ownGrades($items);

        return view('livewire.grades.my-grades', [
            'items' => $items,
            'openIds' => Activity::visibleToStudents()
                ->whereKey($items->pluck('activity_id')->filter())
                ->where(fn (Builder $q) => $q->whereNull('opens_at')->orWhere('opens_at', '<=', now()))
                ->pluck('id')->all(),
            'tree' => $tree,
            'grades' => $grades,
            'totals' => GradeBook::showsTotals($this->course, Auth::user()) ? $tree->totals($grades) : GradeTree::NO_TOTALS,
        ])->layoutData(['course' => $this->course, 'wide' => true]);
    }
}
