<?php

namespace App\Livewire\Grades;

use App\Grades\GradeBook;
use App\Grades\GradeTree;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;

/** Average, lowest and highest grade of every item and of the course. */
class Summary extends GradebookPage
{
    public function render(): View
    {
        $items = GradeBook::items([$this->course->id])->get();
        $items->each->setRelation('course', $this->course->loadMissing('gradeCategories'));
        $tree = new GradeTree($this->course, $items);

        return $this->page('livewire.grades.summary', __('Grade summary'), [
            'items' => $items->filter->takesPoints(),
            'numbers' => GradeBook::statistics($items, $this->students(), Auth::user()),
            'total' => GradeBook::totalStatistics($tree, $items, $this->students(), Auth::user())[0] ?? null,
        ]);
    }
}
