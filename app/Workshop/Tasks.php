<?php

namespace App\Workshop;

use App\Enums\WorkshopPhase;
use App\Grades\GradeBook;
use App\Models\User;
use App\Models\Workshop;
use App\Models\WorkshopAssessment;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Illuminate\Database\Eloquent\Builder;

/** What the phase planner lists under each phase. State: done, todo, missed or info. */
final class Tasks
{
    /** @return array<string, list<array{label: string, state: string, detail?: ?string, url?: ?string}>> keyed by phase */
    public static function forStaff(Workshop $workshop, User $user): array
    {
        $activity = $workshop->activity;
        $canEdit = $user->can('update', $activity);
        $edit = $canEdit ? route('activities.edit', $activity) : null;
        $written = fn (?string $text) => filled($text) ? 'done' : 'todo';

        $expected = GradeBook::students($activity->course)->count();
        $sent = $workshop->submissions()->count();
        $unallocated = $workshop->submissions()->doesntHave('assessments')->count();
        $graded = $workshop->submissions()->where(fn (Builder $either) => $either->whereNotNull('percent')->orWhereNotNull('override_percent'))->count();
        $assessments = self::assessments($workshop);
        $asked = (clone $assessments)->count();
        $made = (clone $assessments)->whereNotNull('assessed_at')->count();
        $judged = (clone $assessments)->whereNotNull('assessed_at')->whereNotNull('quality_percent')->count();

        $formReady = Grading::formReady($workshop);

        $setup = [
            ['label' => __('Write the introduction'), 'state' => $written($activity->intro), 'url' => $edit],
            ['label' => __('Write the instructions for submission'), 'state' => $written($workshop->submission_instructions), 'url' => $edit],
            ['label' => __('Prepare the assessment form'), 'state' => $formReady ? 'done' : 'todo', 'url' => $canEdit ? route('workshops.form', $activity) : null,
                'detail' => $workshop->criteria->isNotEmpty() && ! $formReady ? __('The form does not fit the grading strategy. Complete it and save it again.') : null],
        ];

        if ($workshop->examples_mode !== 'off') {
            $examples = $workshop->examples()->count();
            $ready = $workshop->examples()->whereHas('assessments', fn (Builder $reference) => $reference->where('weight', '>', 0))->count();
            $setup[] = ['label' => __('Prepare example submissions'), 'state' => $examples > 0 && $ready === $examples ? 'done' : 'todo',
                'detail' => __('Ready: :ready of :all', ['ready' => $ready, 'all' => $examples])];
        }

        return [
            WorkshopPhase::Setup->value => $setup,
            WorkshopPhase::Submission->value => [
                ['label' => __('Write the instructions for assessment'), 'state' => $written($workshop->assessment_instructions), 'url' => $edit],
                ['label' => __('Allocate submissions'), 'state' => $sent > 0 && $unallocated === 0 ? 'done' : 'todo', 'url' => route('workshops.allocations', $activity),
                    'detail' => __('Expected: :expected. Submitted: :sent. To allocate: :left.', ['expected' => $expected, 'sent' => $sent, 'left' => $unallocated])],
                ...self::dates(['Open for submissions from' => $workshop->submit_from, 'Submissions deadline' => $activity->due_at], $user),
                ...$workshop->auto_switch ? [['label' => __('The assessment phase starts by itself after the deadline'), 'state' => 'info']] : [],
            ],
            WorkshopPhase::Assessment->value => [
                ['label' => __('Assessments done: :made of :asked', ['made' => $made, 'asked' => $asked]), 'state' => $asked > 0 && $made === $asked ? 'done' : 'info'],
                ...self::dates(['Open for assessment from' => $workshop->assess_from, 'Deadline for assessment' => $workshop->assess_until], $user),
            ],
            WorkshopPhase::Evaluation->value => [
                ['label' => __('Calculate the grades for submissions'), 'state' => $sent > 0 && $graded === $sent ? 'done' : 'todo',
                    'detail' => __('Calculated: :done of :all', ['done' => $graded, 'all' => $sent])],
                ['label' => __('Calculate the grades for assessment'), 'state' => $made > 0 && $judged === $made ? 'done' : 'todo',
                    'detail' => __('Calculated: :done of :all', ['done' => $judged, 'all' => $made])],
                ['label' => __('Write a conclusion'), 'state' => $written($workshop->conclusion), 'url' => $edit],
            ],
            WorkshopPhase::Closed->value => [],
        ];
    }

    /** @return array<string, list<array{label: string, state: string, detail?: ?string, url?: ?string}>> keyed by phase */
    public static function forStudent(Workshop $workshop, User $user): array
    {
        $activity = $workshop->activity;
        $phases = array_column(WorkshopPhase::cases(), 'value');
        $past = fn (WorkshopPhase $phase) => array_search($workshop->phase->value, $phases) > array_search($phase->value, $phases);

        $sent = Submissions::own($activity, $user) !== null;
        $own = self::assessments($workshop)->where('user_id', $user->id)->with('submission:id,user_id')->get();
        [$self, $peers] = $own->partition(fn (WorkshopAssessment $one) => $one->submission->user_id === $user->id);
        $left = $peers->whereNull('assessed_at')->count();
        $late = $past(WorkshopPhase::Assessment) || $workshop->assess_until?->isPast();
        $tasks = [WorkshopPhase::Setup->value => [], WorkshopPhase::Submission->value => [], WorkshopPhase::Assessment->value => [],
            WorkshopPhase::Evaluation->value => [], WorkshopPhase::Closed->value => []];

        if ($workshop->examples_mode !== 'off' && $workshop->examples()->exists()) {
            $untried = Submissions::untriedExamples($workshop, $user);
            $where = $workshop->examples_mode === 'before_assessment' ? WorkshopPhase::Assessment : WorkshopPhase::Submission;
            $tasks[$where->value][] = ['label' => __('Assess the example submissions'), 'state' => $untried === 0 ? 'done' : ($past($where) ? 'missed' : 'todo'),
                'detail' => $untried ? __('Still to do: :count', ['count' => $untried]) : null];
        }

        $tasks[WorkshopPhase::Submission->value] = [
            ...$tasks[WorkshopPhase::Submission->value],
            ['label' => __('Hand in your work'), 'state' => match (true) {
                $sent => 'done',
                $workshop->phase === WorkshopPhase::Setup, Submissions::takesNew($workshop),
                $workshop->phase === WorkshopPhase::Submission && ! Submissions::started($workshop) => 'todo',
                default => 'missed',
            }],
            ...self::dates(['Open for submissions from' => $workshop->submit_from, 'Submissions deadline' => $activity->due_at], $user),
        ];

        if (! in_array($workshop->phase, [WorkshopPhase::Setup, WorkshopPhase::Submission], true)) {
            $state = fn (int $open) => $open === 0 ? 'done' : ($late ? 'missed' : 'todo');

            if ($peers->isNotEmpty()) {
                $tasks[WorkshopPhase::Assessment->value][] = ['label' => __('Assess the work of others'), 'state' => $state($left),
                    'detail' => __('Total: :total. Still to do: :left.', ['total' => $peers->count(), 'left' => $left])];
            }

            if ($self->isNotEmpty()) {
                $tasks[WorkshopPhase::Assessment->value][] = ['label' => __('Assess your own work'), 'state' => $state($self->whereNull('assessed_at')->count())];
            }
        }

        $tasks[WorkshopPhase::Assessment->value] = [
            ...$tasks[WorkshopPhase::Assessment->value],
            ...self::dates(['Open for assessment from' => $workshop->assess_from, 'Deadline for assessment' => $workshop->assess_until], $user),
        ];

        return $tasks;
    }

    /** @return Builder<WorkshopAssessment> of people's work, not of examples */
    public static function assessments(Workshop $workshop): Builder
    {
        return WorkshopAssessment::whereHas('submission', fn (Builder $work) => $work->where('activity_id', $workshop->activity_id)->where('example_number', 0));
    }

    /**
     * @param  array<string, ?CarbonInterface>  $dates  keyed by label
     * @return list<array{label: string, state: string}>
     */
    private static function dates(array $dates, User $user): array
    {
        return collect($dates)->filter()
            ->map(fn ($date, string $label) => ['label' => __($label).': '.LocalTime::display($date, $user), 'state' => 'info'])
            ->values()->all();
    }
}
