<?php

namespace App\Livewire\Grades;

use App\Grades\GradeBook;
use App\Grades\GradeTree;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Url;
use Livewire\WithPagination;

/** Staff read the same report a student sees, for one student or for everyone. */
class UserReport extends GradebookPage
{
    use WithPagination;

    /** A student id, "all", or empty until somebody is chosen. */
    #[Url]
    public string $student = '';

    /** Show what the student sees instead of everything. */
    public bool $as_student = false;

    public function updated(): void
    {
        $this->resetPage();
    }

    public function render(): View
    {
        $everyone = $this->students()->get(['id', 'name']);

        $students = match (true) {
            $this->student === 'all' => $this->students()->paginate(10),
            $this->student === '' => null,
            default => $this->students()->whereKey((int) $this->student)->paginate(1),
        };
        abort_if($this->group === '' && $students?->isEmpty() && $this->student !== 'all', 404);

        $items = GradeBook::items([$this->course->id])->get();
        $items->each->setRelation('course', $this->course->loadMissing('gradeCategories'));
        $grades = GradeBook::gradesFor($items, $students?->modelKeys() ?? [], Auth::user());

        $reports = collect($students?->items())->map(function ($student) use ($items, $grades) {
            $own = $this->as_student ? GradeBook::listedFor(collect([$this->course]), $student)->get($this->course->id, collect()) : $items;
            $marks = $grades->get($student->id, collect());
            $tree = new GradeTree($this->course, $own);

            $totals = $this->as_student && ! GradeBook::showsTotals($this->course, $student) ? GradeTree::NO_TOTALS : $tree->totals($marks);

            return ['student' => $student, 'tree' => $tree, 'grades' => $marks, 'totals' => $totals];
        });

        $ids = $everyone->modelKeys();
        $place = array_search((int) $this->student, $ids, true);

        return $this->page('livewire.grades.user-report', __('User report'), [
            'everyone' => $everyone,
            'students' => $students,
            'reports' => $reports,
            'previous' => $place ? $ids[$place - 1] : null,
            'next' => $place === false ? null : $ids[$place + 1] ?? null,
        ]);
    }
}
