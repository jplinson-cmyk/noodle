<?php

namespace App\Livewire\Grades;

use App\Grades\GradeBook;
use App\Grades\Scales;
use App\Groups\Groups;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\User;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;

/** All grades of one item, or all grades of one student, in one form. */
class SingleView extends GradebookPage
{
    #[Url]
    public string $item = '';

    #[Url]
    public string $student = '';

    /** @var array<int, array{points: string, feedback: string, excluded: bool, hidden: bool, locked: bool}> by the id of the other side: student or item */
    public array $rows = [];

    /** @var array<int, array{points: string, feedback: string, excluded: bool, hidden: bool, locked: bool}> the rows as they were shown, to save only what was changed */
    #[Locked]
    public array $shown = [];

    public string $bulk = 'empty';

    public string $bulk_points = '';

    public function updated(string $property): void
    {
        if (in_array($property, ['item', 'student', 'group'], true)) {
            $this->rows = [];
            $this->resetValidation();

            if ($property === 'item' && $this->item !== '') {
                $this->student = '';
            } elseif ($property === 'student' && $this->student !== '') {
                $this->item = '';
            }
        }
    }

    public function save(): void
    {
        $this->resetValidation();
        $lines = $this->lines();
        $changes = $errors = [];

        foreach ($lines as $id => ['item' => $item, 'student' => $student, 'grade' => $grade]) {
            $typed = $this->rows[$id] ?? null;

            if ($typed === null || $typed == ($this->shown[$id] ?? null) || ! $this->open($item, $student)) {
                continue;
            }

            if ($this->cells($grade) !== $this->shown[$id]) {
                $this->shown[$id] = $this->cells($grade);
                $errors["rows.$id.points"] = __('Somebody else changed this grade to :grade. Save again to use yours.', ['grade' => Scales::format($item, $this->number($grade?->points))]);

                continue;
            }

            $check = validator($typed, [
                'points' => $this->pointsRules($item),
                'feedback' => ['nullable', 'string', 'max:20000'],
                'excluded' => ['boolean'],
                'hidden' => ['boolean'],
                'locked' => ['boolean'],
            ]);

            if ($check->fails()) {
                $errors += collect($check->errors()->keys())
                    ->mapWithKeys(fn (string $field) => ["rows.$id.$field" => $field === 'points' ? $this->pointsMessage($item) : $check->errors()->first($field)])->all();
            } else {
                $changes[] = [$item, $student, $grade, $check->validated() + $this->cells($grade)];
            }
        }

        if ($errors) {
            throw ValidationException::withMessages($errors);
        }

        foreach ($changes as [$item, $student, $grade, $typed]) {
            $this->store($item, $student, $grade, (string) $typed['points'], (string) $typed['feedback'], [
                'excluded' => (bool) $typed['excluded'],
                'is_hidden' => (bool) $typed['hidden'],
                'locked' => (bool) $typed['locked'],
            ]);
        }

        $this->rows = [];
        Flux::toast(variant: 'success', text: trans_choice('{0} Saved. No grade changed.|{1} Saved. 1 grade changed.|[2,*] Saved. :count grades changed.', count($changes)));
    }

    /** Puts one value in every cell, or only in the empty ones. An empty cell filled this way can still be replaced by the activity. */
    public function insert(): void
    {
        abort_if($this->item === '' && $this->student === '', 404);

        // One number cannot stand for a word in the scales of different items.
        $lines = array_filter($this->lines(), fn (array $line) => ($this->item !== '' ? $line['item']->takesPoints() : $line['item']->type === 'value')
            && $this->open($line['item'], $line['student']) && ! $line['grade']?->locked
            && ($this->bulk === 'all' || $line['grade']?->points === null));

        foreach (collect($lines)->pluck('item')->unique('id') as $item) {
            $this->validate(['bulk_points' => ['required', ...$this->pointsRules($item)]], ['bulk_points.*' => $item->displayTitle().': '.$this->pointsMessage($item)]);
        }

        foreach ($lines as ['item' => $item, 'student' => $student, 'grade' => $grade]) {
            GradeBook::record($item, $student, $this->number($this->bulk_points), null, Auth::user(), $grade?->points === null ? 'bulk' : 'gradebook');
        }

        $this->rows = [];
        $this->bulk_points = '';
        Flux::toast(variant: 'success', text: trans_choice('{0} Nothing to fill.|{1} 1 grade filled.|[2,*] :count grades filled.', count($lines)));
    }

    /** Gives up the override and goes back to the activity's own mark. */
    public function clearOverride(int $id): void
    {
        ['item' => $item, 'student' => $student, 'grade' => $grade] = $this->lines()[$id] ?? abort(404);
        $this->authorize('update', [Grade::class, $item, $student]);
        abort_unless((bool) $grade?->overridden, 404);

        GradeBook::record($item, $student, null, null, Auth::user(), 'gradebook');

        unset($this->rows[$id]);
        Flux::toast(variant: 'success', text: __('Override cleared.'));
    }

    public function render(): View
    {
        $lines = $this->lines();

        foreach ($lines as $id => ['grade' => $grade]) {
            if (! isset($this->rows[$id])) {
                $this->rows[$id] = $this->shown[$id] = $this->cells($grade);
            }
        }

        $this->rows = array_intersect_key($this->rows, $lines);

        return $this->page('livewire.grades.single-view', __('Single view'), [
            'lines' => $lines,
            'items' => GradeBook::items([$this->course->id])->get()->where('type', '!=', 'none'),
            'students' => $this->students()->get(['id', 'name']),
            'chosen' => $this->item === '' ? null : $this->item((int) $this->item),
            'can' => fn (array $line) => $this->open($line['item'], $line['student']),
        ]);
    }

    /** @return array<int, array{item: GradeItem, student: User, grade: ?Grade}> */
    private function lines(): array
    {
        $viewer = Auth::user();

        if ($this->item !== '') {
            $item = $this->item((int) $this->item);
            $items = collect([$item]);
            $students = ($item->activity ? Groups::limit($this->students(), $viewer, $item->activity, null, 'users.id') : $this->students())->get();
        } elseif ($this->student !== '') {
            $student = $this->students()->find((int) $this->student);

            if ($student === null) {
                abort_if($this->group === '', 404);

                return []; // Not in the chosen group.
            }

            $students = collect([$student]);
            $items = GradeBook::items([$this->course->id])->get()->where('type', '!=', 'none')
                ->filter(fn (GradeItem $item) => $item->activity === null || Groups::reaches($viewer, $student, $item->activity));
        } else {
            return [];
        }

        $items->each->setRelation('course', $this->course->loadMissing('gradeCategories'));
        $grades = GradeBook::gradesFor($items, $students->pluck('id')->all(), $viewer);
        $byItem = $this->item !== '';

        return $items->crossJoin($students)->mapWithKeys(fn (array $pair) => [
            $byItem ? $pair[1]->id : $pair[0]->id => ['item' => $pair[0], 'student' => $pair[1], 'grade' => $grades->get($pair[1]->id)?->get($pair[0]->id)],
        ])->all();
    }

    /** @return array{points: string, feedback: string, excluded: bool, hidden: bool, locked: bool} */
    private function cells(?Grade $grade): array
    {
        return [
            'points' => $grade?->points === null ? '' : (string) (float) $grade->points,
            'feedback' => (string) $grade?->feedback,
            'excluded' => (bool) $grade?->excluded,
            'hidden' => (bool) $grade?->is_hidden,
            'locked' => (bool) $grade?->locked,
        ];
    }

    /** May this row be changed now? */
    private function open(GradeItem $item, User $student): bool
    {
        return ! $item->isLocked() && Gate::allows('update', [Grade::class, $item, $student]);
    }
}
