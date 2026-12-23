<?php

namespace App\Livewire\CourseTools;

use App\Courses\CourseCompletion;
use App\Enums\CourseRole;
use App\Grades\GradeBook;
use App\Models\Course;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

#[Title('Course completion report')]
class CompletionReport extends Component
{
    use WithPagination;

    #[Locked]
    public Course $course;

    #[Url]
    public string $search = '';

    #[Url]
    public string $order = 'name';

    public function mount(Course $course): void
    {
        $this->authorize('viewReports', $course);

        $this->course = $course;
    }

    public function updated(): void
    {
        $this->resetPage();
    }

    public function render(): View
    {
        $this->authorize('viewReports', $this->course);

        $enrolments = $this->course->enrolments()->active()->where('role', CourseRole::Student)
            ->whereIn('enrolments.user_id', GradeBook::studentsFor($this->course, Auth::user())->reorder()->select('users.id'))
            ->join('users', 'users.id', '=', 'enrolments.user_id')
            ->when(trim($this->search) !== '', fn ($query) => $query->whereLike('users.name', '%'.trim($this->search).'%'))
            // Unfinished last: the order of empty dates differs between databases.
            ->when($this->order === 'completed', fn ($query) => $query->orderByRaw('case when enrolments.completed_at is null then 1 else 0 end')->orderByDesc('enrolments.completed_at'))
            ->orderBy('users.name')->orderBy('users.id')
            ->select('enrolments.*')->with('user')->paginate(25);

        return view('livewire.course-tools.completion-report', [
            'enrolments' => $enrolments,
            ...CourseCompletion::conditions($this->course, $enrolments->getCollection()),
        ])->layoutData(['course' => $this->course, 'wide' => true]);
    }
}
