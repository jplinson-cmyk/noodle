<?php

namespace App\Livewire\Assignments;

use App\Audit\Audit;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\AssignmentOverride;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;

/** Other dates or attempts for one student or one group. */
class Overrides extends Component
{
    private const DATES = ['opens_at' => 'opensAt', 'due_at' => 'dueAt', 'closes_at' => 'closesAt'];

    #[Locked]
    public Activity $activity;

    /** user or group */
    #[Url(except: 'user')]
    public string $for = 'user';

    /** The override in the form; null while adding one. */
    #[Locked]
    public ?int $editing = null;

    /** The id of the student or group it is for. */
    public string $who = '';

    // Empty means "as the assignment".
    public string $opensAt = '';

    public string $dueAt = '';

    public string $closesAt = '';

    public string $attempts = '';

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        abort_if($this->activity->type !== 'assignment' || $this->activity->trashed() || $this->activity->course === null, 404);
        $this->authorize('update', $this->activity);

        $this->updatedFor();
    }

    /** It is also part of a column name, so nothing else may stand there. */
    public function updatedFor(): void
    {
        $this->for = $this->for === 'group' ? 'group' : 'user';
    }

    public function add(): void
    {
        $this->clearForm();
        Flux::modal('override')->show();
    }

    public function edit(int $id): void
    {
        $override = $this->override($id);

        $this->clearForm();
        $this->editing = $override->id;
        $this->for = $override->group_id === null ? 'user' : 'group';
        $this->who = (string) ($override->user_id ?? $override->group_id);
        $this->attempts = (string) $override->max_attempts;

        foreach (self::DATES as $column => $field) {
            $this->{$field} = (string) LocalTime::forInput($override->{$column});
        }

        Flux::modal('override')->show();
    }

    public function save(): void
    {
        $override = $this->editing === null ? $this->activity->assignment->overrides()->make() : $this->override($this->editing);
        $column = "{$this->for}_id";

        if ($this->editing !== null) {
            $this->who = (string) $override->{$column}; // who it is for does not change
        }

        $this->validate([
            'who' => ['required', 'integer', Rule::unique('assignment_overrides', $column)->where('activity_id', $this->activity->id)->ignore($override->id)],
            'opensAt' => ['nullable', 'date'],
            'dueAt' => ['nullable', 'date'],
            'closesAt' => ['nullable', 'date'],
            'attempts' => ['nullable', 'integer', 'between:1,30'],
        ], [
            'who.required' => $this->for === 'user' ? __('Choose a student.') : __('Choose a group.'),
            'who.unique' => __('There is already an override for them. Edit that one.'),
        ], ['opensAt' => __('start date'), 'dueAt' => __('due date'), 'closesAt' => __('cut-off date')]);

        abort_unless($this->editing !== null || $this->people()->has((int) $this->who), 404);

        $override->fill([
            $column => (int) $this->who,
            'max_attempts' => $this->attempts === '' ? null : (int) $this->attempts,
            ...array_map(fn (string $field) => LocalTime::toUtc($this->{$field}), self::DATES),
        ]);
        $this->checkDates($override);

        if (array_filter($override->only([...array_keys(self::DATES), 'max_attempts'])) === []) {
            throw ValidationException::withMessages(['who' => __('Change at least one setting, or there is nothing to override.')]);
        }

        $override->save();
        Audit::log('assignment.override_saved', $this->activity, $this->activity->course, $override->only('user_id', 'group_id'));

        $this->clearForm();
        Flux::modal('override')->close();
        Flux::toast(variant: 'success', text: __('Override saved.'));
    }

    public function delete(int $id): void
    {
        $override = $this->override($id);
        $override->delete();
        Audit::log('assignment.override_deleted', $this->activity, $this->activity->course, $override->only('user_id', 'group_id'));

        Flux::toast(variant: 'success', text: __('Override deleted.'));
    }

    public function render(): View
    {
        $overrides = $this->activity->assignment->overrides()->with(['user', 'group'])
            ->whereNotNull("{$this->for}_id")->get()
            ->sortBy(fn (AssignmentOverride $override) => ($override->user ?? $override->group)->name, SORT_NATURAL | SORT_FLAG_CASE)->values();

        return view('livewire.assignments.overrides', [
            'overrides' => $overrides,
            'people' => $this->people()->except($overrides->pluck("{$this->for}_id")->all()),
            'current' => $this->editing === null ? null : $overrides->find($this->editing),
        ])->title(__('Overrides: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity, 'wide' => true]);
    }

    /** @return Collection<int, string> the names of the students or groups of this course, by id */
    private function people(): Collection
    {
        return $this->for === 'user'
            ? GradeBook::students($this->activity->course)->pluck('name', 'id')
            : $this->activity->course->groups()->pluck('name', 'id')->sort(SORT_NATURAL);
    }

    private function override(int $id): AssignmentOverride
    {
        return $this->activity->assignment->overrides()->findOrFail($id);
    }

    private function clearForm(): void
    {
        $this->reset('editing', 'who', 'opensAt', 'dueAt', 'closesAt', 'attempts');
        $this->resetErrorBag();
    }

    /** The dates that will hold for them, with the assignment's own where nothing else is set. */
    private function checkDates(AssignmentOverride $override): void
    {
        [$opens, $due, $closes] = array_map(fn (string $column) => $override->{$column} ?? $this->activity->{$column}, array_keys(self::DATES));

        $error = match (true) {
            $opens && $due && $due->lte($opens) => ['dueAt' => __('The due date must be after the start date.')],
            $opens && $closes && $closes->lte($opens) => ['closesAt' => __('The cut-off date must be after the start date.')],
            $due && $closes && $closes->lt($due) => ['closesAt' => __('The cut-off date cannot be before the due date.')],
            default => [],
        };

        if ($error !== []) {
            throw ValidationException::withMessages($error);
        }
    }
}
