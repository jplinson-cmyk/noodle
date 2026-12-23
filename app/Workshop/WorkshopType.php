<?php

namespace App\Workshop;

use App\Activities\ActivityType;
use App\Enums\WorkshopPhase;
use App\Enums\WorkshopStrategy;
use App\Files\FileStore;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\GradeItem;
use App\Models\Workshop;
use App\Models\WorkshopAssessment;
use App\Models\WorkshopSubmission;
use App\Support\LocalTime;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class WorkshopType extends ActivityType
{
    public function key(): string
    {
        return 'workshop';
    }

    public function label(): string
    {
        return __('Workshop');
    }

    public function description(): string
    {
        return __('Students hand in work and assess the work of others. They get a grade for both.');
    }

    public function icon(): string
    {
        return 'users';
    }

    public function category(): string
    {
        return 'assessment';
    }

    public function graded(): bool
    {
        return true;
    }

    public function completionRules(): array
    {
        return ['none', 'manual', 'viewed', 'submitted', 'passed'];
    }

    public function defaults(): array
    {
        return [
            'strategy' => 'accumulative',
            'submission_points' => '80',
            'pass_points' => '',
            'assessment_points' => '20',
            'submission_instructions' => '',
            'text_mode' => 'optional',
            'files_mode' => 'optional',
            'max_files' => 1,
            'late_submissions' => false,
            'assessment_instructions' => '',
            'self_assessment' => false,
            'feedback_mode' => 'optional',
            'conclusion' => '',
            'examples_mode' => 'off',
            'auto_switch' => false,
            'submit_from' => '',
            'assess_from' => '',
            'assess_until' => '',
        ];
    }

    public function rules(): array
    {
        return [
            'strategy' => ['required', Rule::enum(WorkshopStrategy::class)],
            'submission_points' => ['required', 'numeric', 'decimal:0,2', 'gt:0', 'max:999999'],
            'pass_points' => ['nullable', 'numeric', 'decimal:0,2', 'min:0', 'lte:settings.submission_points'],
            'assessment_points' => ['required', 'numeric', 'decimal:0,2', 'min:0', 'max:999999'],
            'submission_instructions' => ['nullable', 'string', 'max:50000'],
            'text_mode' => ['required', Rule::in(['off', 'optional', 'required'])],
            'files_mode' => ['required', Rule::in(['off', 'optional', 'required'])],
            'max_files' => ['required', 'integer', 'between:1,7'],
            'late_submissions' => ['boolean'],
            'assessment_instructions' => ['nullable', 'string', 'max:50000'],
            'self_assessment' => ['boolean'],
            'feedback_mode' => ['required', Rule::in(['off', 'optional', 'required'])],
            'conclusion' => ['nullable', 'string', 'max:50000'],
            'examples_mode' => ['required', Rule::in(['off', 'voluntary', 'before_submission', 'before_assessment'])],
            'auto_switch' => ['boolean'],
            'submit_from' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'assess_from' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'assess_until' => ['nullable', 'date_format:Y-m-d\TH:i'],
        ];
    }

    public function settingsView(): string
    {
        return 'livewire.workshop.settings';
    }

    public function load(Activity $a): array
    {
        $workshop = $a->workshop;
        $item = GradeBook::itemFor($a);

        return [
            'submission_points' => (string) (float) $item->max_points,
            'pass_points' => $item->pass_points === null ? '' : (string) (float) $item->pass_points,
            'assessment_points' => (string) (float) $workshop->assessmentItem?->max_points,
            'submit_from' => (string) LocalTime::forInput($workshop->submit_from),
            'assess_from' => (string) LocalTime::forInput($workshop->assess_from),
            'assess_until' => (string) LocalTime::forInput($workshop->assess_until),
            'strategy' => $workshop->strategy->value,
            ...$workshop->only('text_mode', 'files_mode', 'max_files', 'late_submissions', 'self_assessment', 'feedback_mode', 'examples_mode', 'auto_switch'),
            ...array_map(strval(...), $workshop->only('submission_instructions', 'assessment_instructions', 'conclusion')),
        ];
    }

    public function save(Activity $a, array $settings): void
    {
        $workshop = $a->workshop()->firstOrNew();
        $settings['submit_from'] = LocalTime::toUtc($settings['submit_from'] ?: null);
        $settings['assess_from'] = LocalTime::toUtc($settings['assess_from'] ?: null);
        $settings['assess_until'] = LocalTime::toUtc($settings['assess_until'] ?: null);
        $this->check($a, $workshop, $settings);

        $new = ! $workshop->exists;
        $workshop->fill([
            ...collect($settings)->only('strategy', 'assessment_points', 'text_mode', 'files_mode', 'max_files', 'late_submissions', 'self_assessment',
                'feedback_mode', 'examples_mode', 'auto_switch', 'submit_from', 'assess_from', 'assess_until')->all(),
            'submission_instructions' => $settings['submission_instructions'] ?: null,
            'assessment_instructions' => $settings['assessment_instructions'] ?: null,
            'conclusion' => $settings['conclusion'] ?: null,
        ])->save();

        $this->saveItems($a, $workshop, $settings, $new);
        $a->setRelation('workshop', $workshop);

        if ($workshop->phase === WorkshopPhase::Closed) {
            Grading::send($workshop); // the maximum may have changed
        }
    }

    public function component(): string
    {
        return 'workshop.workshop-home';
    }

    public function staffLinks(Activity $a): array
    {
        return [
            ...Gate::allows('update', $a) ? [['label' => __('Assessment form'), 'url' => route('workshops.form', $a)]] : [],
            ['label' => __('Submissions allocation'), 'url' => route('workshops.allocations', $a)],
        ];
    }

    /** The assessment form and the examples with their reference assessment go along; the copy starts in the setup phase. */
    public function duplicate(Activity $from, Activity $to): void
    {
        parent::duplicate($from, $to);

        $ids = ['workshop_criterion_id' => [], 'workshop_level_id' => []];

        foreach ($from->workshop->criteria()->with('levels')->get() as $criterion) {
            $copy = $criterion->replicate()->fill(['activity_id' => $to->id]);
            $copy->save();
            $ids['workshop_criterion_id'][$criterion->id] = $copy->id;

            foreach ($criterion->levels as $level) {
                $newLevel = $copy->levels()->create($level->only('definition', 'points'));
                $ids['workshop_level_id'][$level->id] = $newLevel->id;
            }
        }

        $to->workshop->update($from->workshop->only('error_grades', 'strictness'));

        foreach ($from->workshop->examples()->with('files')->get() as $example) {
            $copy = $example->replicate()->fill(['activity_id' => $to->id]);
            $copy->save();
            $example->files->each(fn ($file) => FileStore::copy($file, $copy));

            if ($reference = Grading::reference($example)) {
                $newReference = $reference->replicate()->fill(['workshop_submission_id' => $copy->id]);
                $newReference->save();

                foreach ($reference->scores as $score) {
                    $newReference->scores()->create([
                        'workshop_criterion_id' => $ids['workshop_criterion_id'][$score->workshop_criterion_id],
                        'workshop_level_id' => $ids['workshop_level_id'][$score->workshop_level_id] ?? null,
                        ...$score->only('points', 'comment'),
                    ]);
                }
            }
        }
    }

    /** Back to the setup phase. The form and the examples are staff's own, so they stay. */
    public function reset(Activity $a): void
    {
        $workshop = $a->workshop;

        $workshop->submissions()->with('files')->get()->each(fn (WorkshopSubmission $submission) => Submissions::delete($submission));
        Submissions::deleteAssessments(WorkshopAssessment::where('weight', 0)
            ->whereHas('submission', fn (Builder $example) => $example->where('activity_id', $a->id)));

        Grading::show($workshop, false);
        $workshop->update(['phase' => WorkshopPhase::Setup, 'scheduled_allocation' => null]);
    }

    public function submitters(Activity $a): array
    {
        return $a->workshop?->submissions()->pluck('user_id')->all() ?? [];
    }

    /** The second grade item belongs to no activity, so it is told what happens to this one. */
    public static function follow(Activity $activity, string $event): void
    {
        $item = $activity->type === 'workshop' ? GradeItem::withTrashed()->find($activity->workshop()->value('assessment_item_id')) : null;

        if ($item) {
            match ($event) {
                'renamed' => GradeBook::updateItem($item, ['title' => self::itemTitle($activity)]),
                'deleted' => $item->delete(),
                'restored' => $item->restore(),
            };
        }
    }

    /** @param  array<string, mixed>  $settings */
    private function check(Activity $a, Workshop $workshop, array $settings): void
    {
        ['assess_from' => $from, 'assess_until' => $until] = $settings;

        $errors = array_filter([
            'settings.strategy' => $workshop->exists && $settings['strategy'] !== $workshop->strategy->value && Grading::formInUse($workshop)
                ? __('The assessment form has already been used, so the grading strategy cannot change.') : null,
            'settings.files_mode' => $settings['text_mode'] === 'off' && $settings['files_mode'] === 'off'
                ? __('Allow text, files or both.') : null,
            'settings.auto_switch' => $settings['auto_switch'] && ! $a->due_at
                ? __('Set a due date first: the switch happens at the submission deadline.') : null,
            'settings.submit_from' => $a->due_at && $settings['submit_from']?->gte($a->due_at)
                ? __('Handing in must start before the submission deadline.') : null,
            'settings.assess_from' => $from && $a->due_at && $from->lt($a->due_at)
                ? __('Assessing cannot start before the submission deadline.') : null,
            'settings.assess_until' => match (true) {
                $until && $from && $until->lte($from) => __('The deadline must be after the start.'),
                $until && $a->due_at && $until->lte($a->due_at) => __('The deadline for assessing must be after the submission deadline.'),
                $until && $a->closes_at && $until->gt($a->closes_at) => __('The deadline for assessing cannot be after the closing date.'),
                default => null,
            },
        ]);

        if ($errors) {
            throw ValidationException::withMessages($errors);
        }
    }

    /**
     * Both items stay hidden until the workshop closes.
     *
     * @param  array<string, mixed>  $settings
     */
    private function saveItems(Activity $a, Workshop $workshop, array $settings, bool $new): void
    {
        $hidden = $new ? ['is_visible' => false] : [];
        $this->updateItem(GradeBook::itemFor($a), 'submission_points', [
            'max_points' => $settings['submission_points'],
            'pass_points' => filled($settings['pass_points']) ? $settings['pass_points'] : null,
        ] + $hidden);

        $second = GradeItem::withTrashed()->find($workshop->assessment_item_id);

        if ((float) $settings['assessment_points'] === 0.0) {
            if ($second?->grades()->whereNotNull('points')->exists()) {
                throw ValidationException::withMessages(['settings.assessment_points' => __('Grades for assessing have already been given, so this cannot be 0.')]);
            }

            if ($second && ! $second->trashed()) {
                GradeBook::deleteManualItem($second);
            }
        } elseif ($second) {
            $second->trashed() && $second->restore();
            $this->updateItem($second, 'assessment_points', ['max_points' => $settings['assessment_points'], 'title' => self::itemTitle($a)]);
        } else {
            $workshop->update(['assessment_item_id' => GradeBook::addManualItem($a->course, [
                'title' => self::itemTitle($a),
                'max_points' => $settings['assessment_points'],
                'is_visible' => $workshop->phase === WorkshopPhase::Closed,
            ])->id]);
        }

        $workshop->unsetRelation('assessmentItem');
    }

    /** @param  array<string, mixed>  $values */
    private function updateItem(GradeItem $item, string $field, array $values): void
    {
        try {
            GradeBook::updateItem($item, $values);
        } catch (ValidationException $e) {
            throw ValidationException::withMessages(collect($e->errors())
                ->mapWithKeys(fn (array $messages, string $key) => ['settings.'.($key === 'max_points' ? $field : $key) => $messages])->all());
        }
    }

    private static function itemTitle(Activity $activity): string
    {
        return mb_substr(__(':title (assessment)', ['title' => $activity->title]), 0, 200);
    }
}
