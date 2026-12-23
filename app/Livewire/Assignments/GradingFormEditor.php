<?php

namespace App\Livewire\Assignments;

use App\Assignments\AdvancedGrading;
use App\Assignments\AssignmentType;
use App\Models\Activity;
use App\Models\GradingCriterion;
use App\Models\GradingForm;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Computed;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** "Advanced grading": choose the method and write the rubric or marking guide. */
class GradingFormEditor extends Component
{
    #[Locked]
    public Activity $activity;

    public string $method = 'simple';

    public string $name = '';

    public string $description = '';

    /** @var array<string, bool> */
    public array $options = GradingForm::OPTIONS;

    /** Each has id (null for a new one), title, student_text, marker_text, max_points and levels of id, points and body. */
    public array $criteria = [];

    /** Comments a marker can insert, for guides. */
    public array $comments = [];

    public function mount(): void
    {
        abort_if($this->activity->type !== 'assignment' || $this->activity->course === null, 404);
        $this->authorize('update', $this->activity);

        $this->method = $this->activity->assignment->grading_method;
        $this->fillIn();
    }

    public function hydrate(): void
    {
        abort_if($this->activity->trashed(), 404);
        $this->authorize('update', $this->activity);
    }

    /** Switching keeps both forms, so going back brings the old one back. */
    public function updatedMethod(): void
    {
        $this->validateOnly('method', ['method' => ['required', 'in:'.implode(',', array_keys(AssignmentType::gradingMethods()))]]);

        if ($this->activity->gradeItem?->type !== 'value') {
            $this->method = 'simple';

            throw ValidationException::withMessages(['method' => __('A rubric or guide needs an assignment that is graded with points.')]);
        }

        $this->activity->assignment->forceFill(['grading_method' => $this->method])->save();
        $this->resetValidation();
        $this->fillIn();
        Flux::toast(variant: 'success', text: __('Grading method changed.'));
    }

    public function addCriterion(): void
    {
        $this->limit($this->criteria, 50);
        $this->criteria[] = $this->emptyCriterion();
    }

    public function duplicateCriterion(int $index): void
    {
        $this->limit($this->criteria, 50);
        $copy = ['id' => null] + ($this->criteria[$index] ?? abort(404));
        $copy['levels'] = array_map(fn (array $level) => ['id' => null] + $level, $copy['levels'] ?? []);
        array_splice($this->criteria, $index + 1, 0, [$copy]);
    }

    public function removeCriterion(int $index): void
    {
        array_splice($this->criteria, $index, 1);
    }

    public function moveCriterion(int $index, int $by): void
    {
        $to = $index + ($by < 0 ? -1 : 1);

        if (isset($this->criteria[$index], $this->criteria[$to])) {
            [$this->criteria[$index], $this->criteria[$to]] = [$this->criteria[$to], $this->criteria[$index]];
        }
    }

    public function addLevel(int $index): void
    {
        abort_unless(isset($this->criteria[$index]), 404);
        $this->limit($this->criteria[$index]['levels'], 20);

        $highest = max([-1, ...array_map(fn ($points) => (float) $points, array_column($this->criteria[$index]['levels'], 'points'))]);
        $this->criteria[$index]['levels'][] = ['id' => null, 'points' => (string) ($highest + 1), 'body' => ''];
    }

    public function removeLevel(int $index, int $level): void
    {
        abort_unless(isset($this->criteria[$index]['levels'][$level]), 404);
        array_splice($this->criteria[$index]['levels'], $level, 1);
    }

    public function addComment(): void
    {
        $this->limit($this->comments, 100);
        $this->comments[] = '';
    }

    public function removeComment(int $index): void
    {
        array_splice($this->comments, $index, 1);
    }

    /** Markers use the form only while it is ready. */
    public function save(bool $ready = true): void
    {
        abort_if($this->method === 'simple', 404);
        $rubric = $this->method === 'rubric';

        $valid = $this->validate([
            'name' => ['required', 'string', 'max:200'],
            'description' => ['nullable', 'string', 'max:10000'],
            'options' => ['array:'.implode(',', array_keys(GradingForm::OPTIONS))],
            'options.*' => ['boolean'],
            'criteria' => ['required', 'array', 'max:50'],
            'criteria.*.id' => ['nullable', 'integer'],
            'criteria.*.title' => ['required', 'string', 'max:200'],
            'criteria.*.student_text' => ['nullable', 'string', 'max:5000'],
            'criteria.*.marker_text' => ['nullable', 'string', 'max:5000'],
            'comments' => ['array', 'max:100'],
            'comments.*' => ['nullable', 'string', 'max:2000'],
            ...($rubric ? [
                'criteria.*.levels' => ['required', 'array', 'min:2', 'max:20'],
                'criteria.*.levels.*.id' => ['nullable', 'integer'],
                'criteria.*.levels.*.points' => ['required', 'numeric', 'decimal:0,2', 'between:0,9999'],
                'criteria.*.levels.*.body' => ['required', 'string', 'max:2000'],
            ] : [
                'criteria.*.max_points' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:9999'],
            ]),
        ], [
            'criteria.required' => __('Add at least one criterion.'),
            'criteria.*.levels.min' => __('A criterion needs at least two levels.'),
        ], [
            'criteria.*.title' => __('criterion'),
            'criteria.*.max_points' => __('maximum score'),
            'criteria.*.levels.*.points' => __('points'),
            'criteria.*.levels.*.body' => __('level description'),
        ]);

        if ($rubric) {
            foreach ($valid['criteria'] as $index => $criterion) {
                $points = array_map('floatval', array_column($criterion['levels'], 'points'));

                if (count(array_unique($points)) !== count($points)) {
                    throw ValidationException::withMessages(["criteria.$index.levels" => __('Two levels of one criterion cannot have the same points.')]);
                }
            }
        }

        AdvancedGrading::save($this->activity, $this->method, [
            ...$valid,
            'status' => $ready ? 'ready' : 'draft',
            'comments' => $valid['comments'] ?? [],
        ]);

        unset($this->form);
        $this->fillIn();
        Flux::toast(variant: 'success', text: $ready ? __('Saved. Markers can use it now.') : __('Draft saved. Markers cannot use it yet.'));
    }

    #[Computed]
    public function form(): ?GradingForm
    {
        return GradingForm::query()->with(['criteria.levels', 'comments'])
            ->where('activity_id', $this->activity->id)->where('method', $this->method)->first();
    }

    public function render(): View
    {
        return view('livewire.assignments.grading-form-editor', [
            'isUsed' => $this->form !== null && AdvancedGrading::isUsed($this->form),
            'maximum' => (float) $this->activity->gradeItem?->max_points,
        ])->title(__('Advanced grading: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity, 'wide' => true]);
    }

    private function fillIn(): void
    {
        unset($this->form);
        $form = $this->form;

        $this->name = $form->name ?? AssignmentType::gradingMethods()[$this->method];
        $this->description = (string) $form?->description;
        $this->options = ($form->options ?? []) + GradingForm::OPTIONS;
        $this->comments = $form?->comments->pluck('body')->all() ?? [];
        $this->criteria = $form?->criteria->map(fn (GradingCriterion $criterion) => [
            'id' => $criterion->id,
            'title' => $criterion->title,
            'student_text' => (string) $criterion->student_text,
            'marker_text' => (string) $criterion->marker_text,
            'max_points' => $criterion->max_points === null ? '' : (string) (float) $criterion->max_points,
            'levels' => $criterion->levels->map(fn ($level) => ['id' => $level->id, 'points' => (string) (float) $level->points, 'body' => $level->body])->all(),
        ])->all() ?? [$this->emptyCriterion()];
    }

    /** @return array<string, mixed> */
    private function emptyCriterion(): array
    {
        return [
            'id' => null, 'title' => '', 'student_text' => '', 'marker_text' => '', 'max_points' => '',
            'levels' => $this->method === 'rubric' ? array_map(fn (int $points) => ['id' => null, 'points' => (string) $points, 'body' => ''], [0, 1, 2]) : [],
        ];
    }

    private function limit(array $rows, int $most): void
    {
        abort_if(count($rows) >= $most, 422);
    }
}
