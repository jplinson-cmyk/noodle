<?php

namespace App\Livewire\Quizzes\Reports;

use App\Audit\Audit;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\QuizOverride;
use App\Quizzes\Attempts;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;

/** Other dates, limits or a password for one student or one group. */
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

    #[Locked]
    public ?int $deleting = null;

    /** The id of the student or group it is for. */
    public string $who = '';

    // Empty means "as the quiz".
    public string $opensAt = '';

    public string $dueAt = '';

    public string $closesAt = '';

    /** In minutes. 0 = no limit. */
    public string $minutes = '';

    /** 0 = unlimited. */
    public string $attempts = '';

    public string $password = '';

    public bool $dropPassword = false;

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        abort_unless($this->activity->type === 'quiz' && $this->activity->course !== null, 404);

        Gate::authorize('update', $this->activity);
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
        $this->minutes = (string) $override->time_limit_minutes;
        $this->attempts = (string) $override->max_attempts;

        foreach (self::DATES as $column => $field) {
            $this->{$field} = (string) LocalTime::forInput($override->{$column});
        }

        Flux::modal('override')->show();
    }

    public function save(): void
    {
        $override = $this->editing === null ? $this->activity->quiz->overrides()->make() : $this->override($this->editing);
        $column = "{$this->for}_id";

        if ($this->editing !== null) {
            $this->who = (string) $override->{$column}; // who it is for does not change
        }

        $this->validate([
            'who' => ['required', 'integer', Rule::unique('quiz_overrides', $column)->where('activity_id', $this->activity->id)->ignore($override->id)],
            'opensAt' => ['nullable', 'date'],
            'dueAt' => ['nullable', 'date'],
            'closesAt' => ['nullable', 'date'],
            'minutes' => ['nullable', 'integer', 'between:0,30000'],
            'attempts' => ['nullable', 'integer', 'between:0,100'],
            'password' => ['nullable', 'string', 'max:72'],
        ], [
            'who.required' => $this->for === 'user' ? __('Choose a student.') : __('Choose a group.'),
            'who.unique' => __('There is already an override for them. Edit that one.'),
        ], [
            'opensAt' => __('open date'), 'dueAt' => __('due date'), 'closesAt' => __('close date'),
            'minutes' => __('time limit'), 'attempts' => __('attempts allowed'),
        ]);

        abort_unless($this->editing !== null || $this->people()->has((int) $this->who), 404);

        $override->fill([
            $column => (int) $this->who,
            'time_limit_minutes' => $this->number($this->minutes),
            'max_attempts' => $this->number($this->attempts),
            ...array_map(fn (string $field) => LocalTime::toUtc($this->{$field}), self::DATES),
            ...match (true) {
                $this->password !== '' => ['password' => $this->password],
                $this->dropPassword => ['password' => null],
                default => [],
            },
        ]);

        $this->checkDates($override);

        if (collect($override->only([...array_keys(self::DATES), 'time_limit_minutes', 'max_attempts', 'password']))->filter(fn ($value) => $value !== null)->isEmpty()) {
            throw ValidationException::withMessages(['who' => __('Change at least one setting, or there is nothing to override.')]);
        }

        DB::transaction(function () use ($override) {
            $override->save();
            Audit::log('quiz.override_saved', $this->activity, $this->activity->course, $override->only('user_id', 'group_id'));
            Attempts::retime($this->activity, $override);
        });

        $this->clearForm();
        Flux::modal('override')->close();
        Flux::toast(__('Override saved.'));
    }

    public function askDelete(int $id): void
    {
        $this->deleting = $this->override($id)->id;
        Flux::modal('delete-override')->show();
    }

    public function delete(): void
    {
        $override = $this->override($this->deleting);

        DB::transaction(function () use ($override) {
            $override->delete();
            Audit::log('quiz.override_deleted', $this->activity, $this->activity->course, $override->only('user_id', 'group_id'));
            Attempts::retime($this->activity, $override);
        });

        $this->deleting = null;
        Flux::modal('delete-override')->close();
        Flux::toast(__('Override deleted.'));
    }

    public function render(): View
    {
        $overrides = $this->activity->quiz->overrides()->with(['user', 'group'])
            ->whereNotNull("{$this->for}_id")->get()
            ->sortBy(fn (QuizOverride $override) => ($override->user ?? $override->group)->name, SORT_NATURAL | SORT_FLAG_CASE)->values();

        return view('livewire.quizzes.reports.overrides', [
            'quiz' => $this->activity->quiz,
            'overrides' => $overrides,
            'people' => $this->people()->except($overrides->pluck("{$this->for}_id")->all()),
            'current' => $this->editing === null ? null : $overrides->find($this->editing),
        ])->title(__('Overrides').': '.$this->activity->title)
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity, 'wide' => true]);
    }

    /** @return Collection<int, string> the names of the students or groups of this course, by id */
    private function people(): Collection
    {
        return $this->for === 'user'
            ? GradeBook::students($this->activity->course)->pluck('name', 'id')
            : $this->activity->course->groups()->pluck('name', 'id')->sort(SORT_NATURAL);
    }

    private function override(?int $id): QuizOverride
    {
        return $this->activity->quiz->overrides()->findOrFail($id);
    }

    private function clearForm(): void
    {
        $this->reset('editing', 'who', 'opensAt', 'dueAt', 'closesAt', 'minutes', 'attempts', 'password', 'dropPassword');
        $this->resetErrorBag();
    }

    private function number(string $value): ?int
    {
        return $value === '' ? null : (int) $value;
    }

    /** The dates that will hold for this student or group, with the quiz's own where nothing else is set. */
    private function checkDates(QuizOverride $override): void
    {
        [$opens, $due, $closes] = array_map(fn (string $column) => $override->{$column} ?? $this->activity->{$column}, array_keys(self::DATES));

        $error = match (true) {
            $opens && $closes && $closes->lte($opens) => ['closesAt' => __('The quiz must close after it opens.')],
            $opens && $due && $due->lt($opens) => ['dueAt' => __('The due date must be after the open date.')],
            $due && $closes && $due->gt($closes) => ['dueAt' => __('The due date must be before the close date.')],
            default => [],
        };

        if ($error !== []) {
            throw ValidationException::withMessages($error);
        }
    }
}
