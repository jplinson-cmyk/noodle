<?php

namespace App\Livewire\Grades;

use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\AuditEvent;
use App\Models\Grade;
use App\Support\LocalTime;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Url;
use Livewire\WithPagination;

/** Every change of a grade, read from the audit log that GradeBook::record() writes. */
class History extends GradebookPage
{
    use WithPagination;

    #[Url]
    public string $student = '';

    #[Url]
    public string $item = '';

    #[Url]
    public string $grader = '';

    public string $from = '';

    public string $to = '';

    public bool $revised = false;

    public function updated(): void
    {
        $this->resetPage();
    }

    public function render(): View
    {
        // A half-typed date filters nothing.
        [$from, $to] = array_map(fn (string $day) => validator(['day' => $day], ['day' => 'required|date_format:Y-m-d'])->passes() ? $day : null, [$this->from, $this->to]);
        $items = GradeBook::items([$this->course->id])->get()->keyBy('id');
        $students = $this->students()->get(['id', 'name'])->keyBy('id');
        $viewer = Auth::user();

        $grades = Grade::query()
            ->whereIn('grade_item_id', $this->item === '' ? $items->keys() : [$this->item((int) $this->item)->id])
            ->whereIn('user_id', $this->student === '' ? $this->students()->reorder()->select('users.id') : [(int) $students->get((int) $this->student)?->id]);

        // An assistant in an activity with separate groups only sees the changes of their own groups.
        foreach ($items->filter(fn ($item) => $item->activity && Groups::visibleTo($viewer, $item->activity) !== null) as $limited) {
            $grades->where(fn (Builder $q) => $q->where('grade_item_id', '!=', $limited->id)
                ->orWhereIn('id', Groups::limit(Grade::query(), $viewer, $limited->activity)->select('id')));
        }

        // Handing in a quiz marks it, so then the event is in the student's own name.
        $byStudent = fn ($own) => $own->from('grades')->whereColumn('grades.id', 'audit_events.subject_id')->whereColumn('grades.user_id', 'audit_events.user_id');
        $base = AuditEvent::where('name', 'grade.changed')->where('course_id', $this->course->id)->where('subject_type', 'grade');
        $graders = $base->clone()->whereNotNull('user_id')->whereNotExists($byStudent)->with('user:id,name')->select('user_id')->distinct()->get()->pluck('user')->filter()->sortBy('name');

        $events = $base->with('user:id,name')
            ->whereIn('subject_id', $grades->select('id'))
            ->when($this->grader === 'none', fn (Builder $q) => $q->where(fn (Builder $automatic) => $automatic->whereNull('user_id')->orWhereExists($byStudent)))
            ->when(ctype_digit($this->grader), fn (Builder $q) => $q->where('user_id', (int) $this->grader))
            ->when($from, fn (Builder $q) => $q->where('created_at', '>=', LocalTime::toUtc($from)))
            ->when($to, fn (Builder $q) => $q->where('created_at', '<', LocalTime::toUtc($to.' +1 day')))
            // A first grade has no earlier event for the same grade.
            ->when($this->revised, fn (Builder $q) => $q->whereExists(fn ($earlier) => $earlier->from('audit_events as earlier')
                ->whereColumn('earlier.subject_id', 'audit_events.subject_id')->where('earlier.subject_type', 'grade')
                ->where('earlier.name', 'grade.changed')->whereColumn('earlier.id', '<', 'audit_events.id')))
            ->orderByDesc('id')->paginate(25);

        return $this->page('livewire.grades.history', __('Grade history'), [
            'items' => $items,
            'students' => $students,
            'graders' => $graders,
            'events' => $events,
            'grades' => Grade::whereKey($events->pluck('subject_id'))->get()->keyBy('id'),
        ]);
    }
}
