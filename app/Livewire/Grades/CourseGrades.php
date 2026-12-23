<?php

namespace App\Livewire\Grades;

use App\Grades\GradeBook;
use App\Grades\GradeTree;
use App\Models\Course;
use App\Models\Grade;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Models\User;
use App\Support\EditMode;
use App\Support\LocalTime;
use App\Support\Preferences;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Validator;
use Livewire\Attributes\Locked;
use Livewire\WithPagination;

/** The grader report: students down, grade items across, grouped by category. */
class CourseGrades extends GradebookPage
{
    use EditsGradeItems, WithPagination;

    /** Read out by screen readers after each save. */
    #[Locked]
    public string $status = '';

    /** @var array<string, string> messages for cells that were refused, keyed "item-student" */
    #[Locked]
    public array $cellErrors = [];

    #[Locked]
    public ?int $markItemId = null;

    #[Locked]
    public ?int $markStudentId = null;

    public string $points = '';

    public string $feedback = '';

    public bool $excluded = false;

    public bool $hide_grade = false;

    public string $hide_until = '';

    public bool $lock_grade = false;

    public string $search = '';

    public string $first = '';

    public string $last = '';

    /** "name", "last" (the last word of the name) or a grade item id. */
    #[Locked]
    public string $sort = 'name';

    #[Locked]
    public bool $descending = false;

    public int $perPage = 25;

    /** @var list<string> columns this person collapsed: "item-1", "total-2", and "total-0" for the course total */
    #[Locked]
    public array $collapsed = [];

    public function mount(Course $course): void
    {
        parent::mount($course);
        $this->collapsed = (array) Preferences::get(Auth::user(), 'grades.collapsed.'.$course->id, []);
    }

    public function updated(string $property): void
    {
        if (in_array($property, ['search', 'first', 'last', 'group', 'perPage'], true)) {
            $this->resetPage();
            $this->cellErrors = [];
        }
    }

    public function updatedPage(): void
    {
        $this->cellErrors = [];
    }

    public function sortBy(string $column): void
    {
        $this->descending = $this->sort === $column && ! $this->descending;
        $this->sort = in_array($column, ['name', 'last'], true) ? $column : (string) $this->item((int) $column)->id;
        $this->resetPage();
    }

    /** Kept for this person and course, so the table looks the same next time. */
    public function collapse(string $column, bool $collapsed): void
    {
        abort_unless(preg_match('/^(item|total)-\d{1,18}$/', $column) === 1, 404);

        // Columns that are gone by now drop out.
        $columns = collect(GradeBook::tree($this->course)->rows())->map(fn (array $row) => $row['kind'].'-'.($row['depth'] === 0 && $row['kind'] === 'total' ? 0 : $row['node']->id));
        $this->collapsed = $columns->intersect($collapsed ? [...$this->collapsed, $column] : array_diff($this->collapsed, [$column]))->values()->all();
        Preferences::set(Auth::user(), 'grades.collapsed.'.$this->course->id, $this->collapsed);
    }

    /** One cell of the table. An empty value clears the mark. */
    public function saveMark(int $itemId, int $studentId, string $value): void
    {
        [$item, $student] = $this->cell($itemId, $studentId);

        $check = Validator::make(['points' => trim($value)], ['points' => $this->pointsRules($item)]);

        if ($check->fails()) {
            $this->cellErrors["$itemId-$studentId"] = $this->pointsMessage($item);
            $this->status = '';

            return;
        }

        $grade = GradeBook::record($item, $student, $this->number($value), null, Auth::user(), 'gradebook');

        // A cleared mark comes back as the activity's own mark, which is not what the cell shows.
        if ($grade->points !== null && trim($value) === '') {
            $this->dispatch('marks-changed');
        }

        unset($this->cellErrors["$itemId-$studentId"]);
        $this->status = $grade->points === null
            ? __('Mark cleared: :student, :item.', ['student' => $student->name, 'item' => $item->displayTitle()])
            : __('Saved :mark: :student, :item.', ['mark' => (float) $grade->points, 'student' => $student->name, 'item' => $item->displayTitle()]);
    }

    public function openMark(int $itemId, int $studentId): void
    {
        [$item, $student] = $this->cell($itemId, $studentId);
        $grade = $item->grades()->where('user_id', $student->id)->first();

        $this->resetValidation();
        $this->markItemId = $item->id;
        $this->markStudentId = $student->id;
        $this->points = $grade?->points === null ? '' : (string) (float) $grade->points;
        $this->feedback = (string) $grade?->feedback;
        $this->excluded = (bool) $grade?->excluded;
        $this->hide_grade = (bool) $grade?->is_hidden;
        $this->hide_until = (string) LocalTime::forInput($grade?->hidden_until);
        $this->lock_grade = (bool) $grade?->locked;

        $this->modal('mark-details')->show();
    }

    public function saveDetails(): void
    {
        [$item, $student] = $this->cell((int) $this->markItemId, (int) $this->markStudentId);

        $this->points = trim($this->points);
        $this->validate([
            'points' => $this->pointsRules($item),
            'feedback' => ['nullable', 'string', 'max:20000'],
            'hide_until' => ['nullable', 'date'],
        ], array_fill_keys(['points.numeric', 'points.integer', 'points.decimal', 'points.min', 'points.max'], $this->pointsMessage($item)));

        $this->store($item, $student, $item->grades()->where('user_id', $student->id)->first(), $this->points, $this->feedback, [
            'excluded' => $this->excluded,
            'is_hidden' => $this->hide_grade,
            'hidden_until' => $this->hide_grade ? LocalTime::toUtc($this->hide_until) : null,
            'locked' => $this->lock_grade,
        ]);

        $this->closeMark();
    }

    /** For a quiz this also recalculates the score. */
    public function useActivityMark(): void
    {
        [$item, $student] = $this->cell((int) $this->markItemId, (int) $this->markStudentId);

        abort_if($item->activity_id === null, 404);

        GradeBook::record($item, $student, null, null, Auth::user(), 'gradebook');

        $this->closeMark();
    }

    public function useQuizScore(): void
    {
        abort_unless(GradeBook::isQuiz($this->item((int) $this->markItemId)), 404);

        $this->useActivityMark();
    }

    public function fillZeros(int $itemId): void
    {
        $item = $this->item($itemId);
        $this->authorize('update', [Grade::class, $item]);

        $count = GradeBook::fillZeros($item, Auth::user(), $this->students());
        $this->dispatch('marks-changed');

        Flux::toast(variant: 'success', text: trans_choice('{0} Everyone already has a mark.|{1} 1 student was given 0.|[2,*] :count students were given 0.', $count));
    }

    public function setCategoryHidden(int $categoryId, bool $hidden): void
    {
        $category = $this->category($categoryId);
        $this->authorize('create', [GradeItem::class, $this->course]);

        GradeBook::hide($category, $hidden);

        Flux::toast(variant: 'success', text: $hidden ? __('Marks hidden from students.') : __('Marks released.'));
    }

    public function setCategoryLocked(int $categoryId, bool $locked): void
    {
        $category = $this->category($categoryId);
        $this->authorize('create', [GradeItem::class, $this->course]);

        GradeBook::lock($category, $locked);

        Flux::toast(variant: 'success', text: $locked ? __('Grades locked.') : __('Grades unlocked.'));
    }

    public function render(): View
    {
        $items = GradeBook::items([$this->course->id])->get();
        $items->each->setRelation('course', $this->course->loadMissing('gradeCategories')); // The policy and the totals read it for every column.
        $tree = new GradeTree($this->course, $items);
        $students = $this->filtered()->paginate(in_array($this->perPage, [10, 25, 50, 100], true) ? $this->perPage : 25);
        $grades = GradeBook::gradesFor($items, $students->modelKeys(), Auth::user());
        [$columns, $headings, $folded] = $this->layOut($tree);

        return $this->page('livewire.grades.course-grades', __('Grader report'), [
            'items' => $items,
            'tree' => $tree,
            'columns' => $columns,
            'headings' => $headings,
            'folded' => $folded,
            'students' => $students,
            'grades' => $grades,
            'averages' => GradeBook::statistics($items, $this->students(), Auth::user()),
            'totalAverages' => GradeBook::totalStatistics($tree, $items, $this->students(), Auth::user()),
            'markItem' => $items->find($this->markItemId),
            'markStudent' => $this->markStudentId === null ? null : $students->find($this->markStudentId),
            'editedItem' => $items->find($this->itemId),
            'editing' => EditMode::on(),
            'canManage' => Auth::user()->can('create', [GradeItem::class, $this->course]),
        ]);
    }

    /** @return Builder<User> */
    private function filtered(): Builder
    {
        return $this->students()
            ->when(trim($this->search) !== '', fn (Builder $q) => $q->where(fn (Builder $either) => $either
                ->whereLike('name', '%'.trim($this->search).'%')
                ->orWhereLike('email', '%'.trim($this->search).'%')))
            ->when(ctype_alpha($this->first), fn (Builder $q) => $q->whereLike('name', $this->first[0].'%'))
            ->when(ctype_alpha($this->last), fn (Builder $q) => $q->whereLike('name', '% '.$this->last[0].'%'))
            ->reorder()
            // Take away everything up to the last space. Works the same in SQLite and PostgreSQL.
            ->when($this->sort === 'last', fn (Builder $q) => $q->orderByRaw("lower(replace(name, rtrim(name, replace(name, ' ', '')), '')) ".($this->descending ? 'desc' : 'asc')))
            ->when(ctype_digit($this->sort), fn (Builder $q) => $q->orderBy(
                // Nobody marked counts as lowest, the same in every database.
                GradeBook::reachableGrades(GradeBook::items([$this->course->id])->whereKey((int) $this->sort)->get(), Auth::user())
                    ->selectRaw('coalesce(max(points), -1)')->whereColumn('user_id', 'users.id'),
                $this->descending ? 'desc' : 'asc',
            ))
            ->orderBy('name', $this->sort === 'name' && $this->descending ? 'desc' : 'asc')->orderBy('id');
    }

    /**
     * The columns from left to right, one row of category headings per level above them, and the collapsed columns.
     *
     * @return array{array<string, array{kind: string, node: GradeItem|GradeCategory}>, list<list<array{category: ?GradeCategory, span: int}>>, array<string, GradeItem|GradeCategory>}
     */
    private function layOut(GradeTree $tree): array
    {
        $columns = $path = $paths = $collapsed = [];

        foreach ($tree->rows() as $row) {
            if ($row['kind'] === 'category') {
                $path[] = $row['node'];

                continue;
            }

            $key = $row['kind'].'-'.($row['node']->is($tree->root) ? 0 : $row['node']->id);

            if (in_array($key, $this->collapsed, true)) {
                $collapsed[$key] = $row['node'];
            } else {
                $columns[$key] = $row;
                $paths[] = $path;
            }

            if ($row['kind'] === 'total') {
                array_pop($path);
            }
        }

        $headings = [];

        for ($level = 0; $level < max([0, ...array_map(count(...), $paths)]); $level++) {
            $line = [];

            foreach ($paths as $above) {
                $category = $above[$level] ?? null;
                $end = array_key_last($line);

                if ($end !== null && $line[$end]['category']?->id === $category?->id) {
                    $line[$end]['span']++;
                } else {
                    $line[] = ['category' => $category, 'span' => 1];
                }
            }

            $headings[] = $line;
        }

        return [$columns, $headings, $collapsed];
    }

    /** @return array{GradeItem, User} */
    private function cell(int $itemId, int $studentId): array
    {
        $item = $this->item($itemId);
        $student = $this->reachable($item, $studentId);

        $this->authorize('update', [Grade::class, $item, $student]);

        return [$item, $student];
    }

    private function closeMark(): void
    {
        unset($this->cellErrors["{$this->markItemId}-{$this->markStudentId}"]);
        $this->modal('mark-details')->close();
        $this->dispatch('marks-changed');
        Flux::toast(variant: 'success', text: __('Mark saved.'));
    }
}
