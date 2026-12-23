<?php

namespace App\Livewire\Workshop;

use App\Enums\WorkshopPhase;
use App\Enums\WorkshopStrategy;
use App\Models\Activity;
use App\Models\Workshop;
use App\Models\WorkshopAssessment;
use App\Models\WorkshopCriterion;
use App\Models\WorkshopSubmission;
use App\Workshop\Grading;
use App\Workshop\Tasks;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** One person's own assessment of one submission: to fill in while that is allowed, afterwards to read. */
class Assess extends Component
{
    #[Locked]
    public Activity $activity;

    #[Locked]
    public int $submissionId;

    /** @var array<int, array<string, mixed>> keyed by criterion id: points, level, comment */
    public array $answers = [];

    public string $feedback = '';

    public function mount(Activity $activity, int $submissionId): void
    {
        abort_unless($activity->workshop !== null, 404);
        $submission = $this->submission();
        Gate::authorize('view', $submission);

        $own = $this->own($submission);

        if ($own?->assessed_at === null) {
            // Not yet, or no longer: the page itself says why. A refusal without a reason is an error page.
            $access = Gate::inspect('assess', $submission);
            blank($access->message()) && $access->authorize();
        }

        $this->fillFrom($own);
    }

    public function hydrate(): void
    {
        Gate::authorize('view', $this->submission());
    }

    /** $then is close, next or stay. */
    public function save(string $then = 'close'): void
    {
        $submission = $this->submission();
        Gate::authorize('assess', $submission);

        $workshop = $this->workshop();
        abort_unless(Grading::formReady($workshop), 403, __('The assessment form is not ready yet.'));
        $valid = $this->validate(...$this->checks($workshop));

        Grading::assess($submission, Auth::user(), $workshop->criteria->mapWithKeys(fn (WorkshopCriterion $criterion) => [
            $criterion->id => $this->answer($workshop, $criterion, $valid['answers'][$criterion->id] ?? []),
        ])->all(), $workshop->feedback_mode === 'off' ? null : ($valid['feedback'] ?? null ?: null));

        Flux::toast(variant: 'success', text: __('Assessment saved.'));

        $next = $then === 'next' ? $this->next() : null;

        match (true) {
            $next !== null => $this->redirectRoute('workshops.assess', [$this->activity, $next->workshop_submission_id], navigate: true),
            $then === 'stay' || $submission->isExample() => null, // an example shows the comparison now
            default => $this->redirectRoute('activities.show', $this->activity, navigate: true),
        };
    }

    public function render(): View
    {
        $user = Auth::user();
        $workshop = $this->workshop();
        $submission = $this->submission();
        $own = $this->own($submission)?->load('scores');
        $staff = $user->canMark($this->activity->course);
        $access = Gate::inspect('assess', $submission);

        return view('livewire.workshop.assess', [
            'workshop' => $workshop,
            'submission' => $submission->load('files', 'user'),
            'own' => $own,
            'staff' => $staff,
            'formReady' => Grading::formReady($workshop),
            'canAssess' => $access->allowed(),
            'refusal' => $access->message(),
            'reference' => $submission->isExample() && ! $staff && $own?->assessed_at ? Grading::reference($submission)?->load('scores') : null,
            'hasNext' => ! $submission->isExample() && $this->next() !== null,
            'closed' => $workshop->phase === WorkshopPhase::Closed,
            'showsQuality' => $workshop->assessmentItem === null || Grading::shown($workshop->assessmentItem, $user),
        ])->title($submission->isExample() ? __('Assess an example') : __('Assess a submission'))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function submission(): WorkshopSubmission
    {
        return WorkshopSubmission::where('activity_id', $this->activity->id)->findOrFail($this->submissionId)
            ->setRelation('activity', $this->activity)->setRelation('workshop', $this->activity->workshop);
    }

    private function workshop(): Workshop
    {
        return $this->activity->workshop->loadMissing('criteria.levels');
    }

    /** For an example, all staff share one assessment: the reference. */
    private function own(WorkshopSubmission $submission): ?WorkshopAssessment
    {
        return $submission->isExample() && Auth::user()->canMark($this->activity->course)
            ? Grading::reference($submission)
            : $submission->assessments()->where('user_id', Auth::id())->first();
    }

    /** The next piece of work this person still has to assess. */
    private function next(): ?WorkshopAssessment
    {
        return Tasks::assessments($this->activity->workshop)->where('user_id', Auth::id())
            ->whereNull('assessed_at')->where('workshop_submission_id', '!=', $this->submissionId)->orderBy('id')->first();
    }

    private function fillFrom(?WorkshopAssessment $assessment): void
    {
        $scores = $assessment?->scores->keyBy('workshop_criterion_id');
        $this->feedback = (string) $assessment?->feedback;

        foreach ($this->workshop()->criteria as $criterion) {
            $score = $scores?->get($criterion->id);

            $this->answers[$criterion->id] = [
                'points' => $score?->points === null ? '' : (string) (float) $score->points,
                'level' => (string) $score?->workshop_level_id,
                'comment' => (string) $score?->comment,
            ];
        }
    }

    /** @return array{0: array<string, mixed>, 1: array<string, string>, 2: array<string, string>} rules, messages, names */
    private function checks(Workshop $workshop): array
    {
        $rules = ['feedback' => [$workshop->feedback_mode === 'required' ? 'required' : 'nullable', 'string', 'max:20000']];
        $names = ['feedback' => __('overall feedback')];

        foreach ($workshop->criteria as $number => $criterion) {
            $field = "answers.$criterion->id";
            $rules += match ($workshop->strategy) {
                WorkshopStrategy::Accumulative => ["$field.points" => ['required', 'numeric', 'decimal:0,2', 'between:0,'.(float) $criterion->max_points]],
                WorkshopStrategy::Errors => ["$field.points" => ['required', Rule::in(['0', '1'])]],
                WorkshopStrategy::Rubric => ["$field.level" => ['required', Rule::in($criterion->levels->modelKeys())]],
                WorkshopStrategy::Comments => [],
            };
            $rules["$field.comment"] = [$workshop->strategy === WorkshopStrategy::Comments ? 'required' : 'nullable', 'string', 'max:10000'];
            $names += array_fill_keys(["$field.points", "$field.level"], __('grade for criterion :number', ['number' => $number + 1]))
                + ["$field.comment" => __('comment for criterion :number', ['number' => $number + 1])];
        }

        return [$rules, ['required' => __('Fill in the :attribute.')], $names];
    }

    /**
     * @param  array<string, mixed>  $given
     * @return array{points: ?float, level: ?int, comment: ?string}
     */
    private function answer(Workshop $workshop, WorkshopCriterion $criterion, array $given): array
    {
        $level = $workshop->strategy === WorkshopStrategy::Rubric ? $criterion->levels->find((int) $given['level']) : null;

        return [
            'points' => match ($workshop->strategy) {
                WorkshopStrategy::Comments => null,
                WorkshopStrategy::Rubric => (float) $level->points,
                default => (float) $given['points'],
            },
            'level' => $level?->id,
            'comment' => ($given['comment'] ?? null) ?: null,
        ];
    }
}
