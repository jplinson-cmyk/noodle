<?php

namespace App\Livewire\Workshop;

use App\Enums\WorkshopStrategy;
use App\Models\Activity;
use App\Models\WorkshopCriterion;
use App\Models\WorkshopLevel;
use App\Workshop\Grading;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Validator;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The form people fill in when they assess. It locks as soon as someone has used it. */
class FormEditor extends Component
{
    private const MAX_CRITERIA = 30;

    #[Locked]
    public Activity $activity;

    /** @var list<array<string, mixed>> */
    public array $rows = [];

    /** @var array<int, mixed> the grade in percent for each number of mistakes */
    public array $errorGrades = [];

    public function mount(Activity $activity): void
    {
        abort_unless($activity->workshop !== null, 404);
        Gate::authorize('update', $activity);

        $this->rows = $activity->workshop->criteria()->with('levels')->get()->map(fn (WorkshopCriterion $criterion) => [
            'description' => $criterion->description,
            'max_points' => (string) (float) $criterion->max_points,
            'weight' => $criterion->weight,
            'no_label' => (string) $criterion->no_label,
            'yes_label' => (string) $criterion->yes_label,
            'levels' => $criterion->levels->map(fn (WorkshopLevel $level) => ['definition' => $level->definition, 'points' => (string) (float) $level->points])->all(),
        ])->all() ?: [$this->blankRow(), $this->blankRow(), $this->blankRow()];

        $this->errorGrades = $activity->workshop->error_grades ?? [];
        $this->fillErrorGrades();
    }

    public function updated(string $property): void
    {
        if (str_starts_with($property, 'rows.')) {
            $this->fillErrorGrades();
        }
    }

    public function addRow(): void
    {
        abort_if(count($this->rows) >= self::MAX_CRITERIA, 422);

        $this->rows[] = $this->blankRow();
        $this->fillErrorGrades();
    }

    public function removeRow(int $row): void
    {
        unset($this->rows[$row]);
        $this->rows = array_values($this->rows);
        $this->fillErrorGrades();
        $this->resetValidation();
    }

    /** $step is -1 (up) or 1 (down). */
    public function moveRow(int $row, int $step): void
    {
        if (isset($this->rows[$row], $this->rows[$row + $step])) {
            [$this->rows[$row], $this->rows[$row + $step]] = [$this->rows[$row + $step], $this->rows[$row]];
        }
    }

    public function addLevel(int $row): void
    {
        abort_unless(isset($this->rows[$row]) && count($this->rows[$row]['levels']) < 10, 422);

        $this->rows[$row]['levels'][] = ['definition' => '', 'points' => (string) count($this->rows[$row]['levels'])];
    }

    public function removeLevel(int $row, int $level): void
    {
        unset($this->rows[$row]['levels'][$level]);
        $this->rows[$row]['levels'] = array_values($this->rows[$row]['levels']);
        $this->resetValidation();
    }

    public function save(): void
    {
        Gate::authorize('update', $this->activity);

        // A criterion nobody wrote anything in was not meant to be there.
        $this->rows = array_values(array_filter($this->rows, fn (mixed $row) => is_array($row) && filled($row['description'] ?? null))) ?: [$this->blankRow()];
        $strategy = $this->activity->workshop->strategy;
        $this->fillErrorGrades();

        $valid = $this->withValidator(function (Validator $validator) use ($strategy) {
            $validator->after(function (Validator $validator) use ($strategy) {
                foreach ($strategy === WorkshopStrategy::Rubric ? $this->rows : [] as $index => $row) {
                    if (collect($row['levels'] ?? [])->pluck('points')->map(floatval(...))->unique()->count() < 2) {
                        $validator->errors()->add("rows.$index.levels", __('Add at least two levels with different points.'));
                    }
                }
            });
        })->validate($this->rulesFor($strategy), attributes: [
            'rows.*.description' => __('description'),
            'rows.*.max_points' => __('best possible grade'),
            'rows.*.weight' => __('weight'),
            'rows.*.levels.*.definition' => __('level'),
            'rows.*.levels.*.points' => __('points'),
            'errorGrades.*' => __('grade'),
        ]);

        $saved = DB::transaction(function () use ($valid, $strategy) {
            $workshop = $this->activity->workshop()->lockForUpdate()->firstOrFail();

            if (Grading::formInUse($workshop)) {
                return false;
            }

            WorkshopLevel::whereIn('workshop_criterion_id', $workshop->criteria()->reorder()->select('id'))->delete();
            $workshop->criteria()->reorder()->delete();

            foreach ($valid['rows'] as $position => $row) {
                $criterion = $workshop->criteria()->create(collect($row)->except('levels')->map(fn ($value) => $value === '' ? null : $value)->all() + ['position' => $position]);
                $criterion->levels()->createMany($strategy === WorkshopStrategy::Rubric ? $row['levels'] : []);
            }

            $workshop->update(['error_grades' => $strategy === WorkshopStrategy::Errors ? $valid['errorGrades'] : null]);

            return true;
        });

        $this->activity->unsetRelation('workshop');

        $saved
            ? Flux::toast(variant: 'success', text: __('Assessment form saved.'))
            : $this->addError('rows', __('Someone has used this form in the meantime, so it can no longer change.'));
    }

    public function render(): View
    {
        Gate::authorize('update', $this->activity);

        return view('livewire.workshop.form-editor', [
            'workshop' => $this->activity->workshop,
            'inUse' => Grading::formInUse($this->activity->workshop),
        ])->title(__('Assessment form: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @return array<string, mixed> */
    private function blankRow(): array
    {
        return [
            'description' => '', 'max_points' => '10', 'weight' => 1, 'no_label' => '', 'yes_label' => '',
            'levels' => array_map(fn (int $points) => ['definition' => '', 'points' => (string) $points], range(0, 3)),
        ];
    }

    /** One line for each possible number of mistakes. Grades nobody touched stay evenly spread between 100% and 0%. */
    private function fillErrorGrades(): void
    {
        $most = $this->activity->workshop->strategy === WorkshopStrategy::Errors
            ? min(200, (int) collect($this->rows)->filter(fn (mixed $row) => filled($row['description'] ?? null))->sum(fn (array $row) => max(0, (int) ($row['weight'] ?? 0))))
            : 0;
        $spread = fn (int $most) => $most ? collect(range(1, $most))->mapWithKeys(fn (int $count) => [$count => (int) round(100 - 100 * $count / $most)])->all() : [];
        $typed = $this->errorGrades == $spread(count($this->errorGrades)) ? [] : $this->errorGrades;

        $this->errorGrades = array_intersect_key(array_replace($spread($most), $typed), $spread($most));
    }

    /** @return array<string, mixed> */
    private function rulesFor(WorkshopStrategy $strategy): array
    {
        return [
            'rows' => ['required', 'array', 'list', 'max:'.self::MAX_CRITERIA],
            'rows.*.description' => ['required', 'string', 'max:10000'],
            ...match ($strategy) {
                WorkshopStrategy::Accumulative => [
                    'rows.*.max_points' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:1000'],
                    'rows.*.weight' => ['required', 'integer', 'between:1,16'],
                ],
                WorkshopStrategy::Errors => [
                    'rows.*.weight' => ['required', 'integer', 'between:1,16'],
                    'rows.*.no_label' => ['nullable', 'string', 'max:50'],
                    'rows.*.yes_label' => ['nullable', 'string', 'max:50'],
                    'errorGrades' => ['array'],
                    'errorGrades.*' => ['required', 'numeric', 'decimal:0,2', 'between:0,100'],
                ],
                WorkshopStrategy::Rubric => [
                    'rows.*.levels' => ['required', 'array', 'list', 'max:10'],
                    'rows.*.levels.*.definition' => ['required', 'string', 'max:2000'],
                    'rows.*.levels.*.points' => ['required', 'numeric', 'decimal:0,2', 'between:0,1000'],
                ],
                WorkshopStrategy::Comments => [],
            },
        ];
    }
}
