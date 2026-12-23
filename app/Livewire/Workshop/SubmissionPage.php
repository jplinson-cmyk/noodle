<?php

namespace App\Livewire\Workshop;

use App\Enums\WorkshopPhase;
use App\Grades\GradeBook;
use App\Models\Activity;
use App\Models\GradeItem;
use App\Models\WorkshopAssessment;
use App\Models\WorkshopSubmission;
use App\Workshop\Grading;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** One piece of work with the assessments it received. Staff correct both grades here in the evaluation phase. */
class SubmissionPage extends Component
{
    #[Locked]
    public Activity $activity;

    #[Locked]
    public int $submissionId;

    /** In marks, not percent. Empty means the calculated grade counts. */
    public string $grade = '';

    public string $feedback = '';

    public bool $publish = false;

    /** @var array<int, array{weight: mixed, grade: mixed, feedback: mixed}> keyed by assessment id */
    public array $reviews = [];

    public function mount(Activity $activity, int $submissionId): void
    {
        abort_unless($activity->workshop !== null, 404);
        $submission = $this->submission();
        Gate::authorize('view', $submission);

        if (Gate::allows('evaluate', $submission)) {
            $this->grade = $this->marks($submission->override_percent, GradeBook::itemFor($activity));
            $this->feedback = (string) $submission->feedback;
            $this->publish = $submission->is_published;
            $this->reviews = $submission->assessments->mapWithKeys(fn (WorkshopAssessment $one) => [$one->id => [
                'weight' => $one->weight,
                'grade' => $this->marks($one->quality_override, $activity->workshop->assessmentItem),
                'feedback' => (string) $one->reviewer_feedback,
            ]])->all();
        }
    }

    public function saveGrade(): void
    {
        $submission = $this->submission();
        Gate::authorize('evaluate', $submission);
        $item = GradeBook::itemFor($this->activity);

        $valid = $this->validate([
            'grade' => ['nullable', 'numeric', 'decimal:0,2', 'between:0,'.(float) $item->max_points],
            'feedback' => ['nullable', 'string', 'max:20000'],
            'publish' => ['boolean'],
        ]);

        Grading::override($submission, Auth::user(), $this->percent($valid['grade'], $item), $valid['feedback'] ?: null, $valid['publish']);
        Flux::toast(variant: 'success', text: __('Saved.'));
    }

    public function saveReview(int $assessmentId): void
    {
        $submission = $this->submission();
        Gate::authorize('evaluate', $submission);
        $assessment = $submission->assessments()->findOrFail($assessmentId)->setRelation('submission', $submission);
        abort_if($assessment->user_id === Auth::id(), 403);
        $item = $this->activity->workshop->assessmentItem;

        $valid = $this->validate([
            "reviews.$assessmentId.weight" => ['required', 'integer', 'between:0,16'],
            "reviews.$assessmentId.grade" => ['nullable', 'numeric', 'decimal:0,2', 'between:0,'.(float) $item?->max_points],
            "reviews.$assessmentId.feedback" => ['nullable', 'string', 'max:20000'],
        ], attributes: [
            "reviews.$assessmentId.weight" => __('weight'),
            "reviews.$assessmentId.grade" => __('grade'),
            "reviews.$assessmentId.feedback" => __('feedback'),
        ])['reviews'][$assessmentId];

        Grading::overrideAssessing($assessment, Auth::user(), (int) $valid['weight'], $this->percent($valid['grade'] ?? null, $item), ($valid['feedback'] ?? null) ?: null);
        Grading::calculate($this->activity->workshop); // the weight changes the average
        Flux::toast(variant: 'success', text: __('Saved.'));
    }

    public function render(): View
    {
        $user = Auth::user();
        $workshop = $this->activity->workshop->loadMissing('criteria.levels');
        $submission = $this->submission();
        Gate::authorize('view', $submission);
        $staff = $user->canMark($this->activity->course);
        $item = GradeBook::itemFor($this->activity);
        $finished = $workshop->phase === WorkshopPhase::Closed && $submission->user_id === $user->id && ! $submission->isExample();
        $shown = $finished && Grading::shown($item, $user);

        return view('livewire.workshop.submission-page', [
            'workshop' => $workshop,
            'submission' => $submission->load('files', 'user'),
            'staff' => $staff,
            'item' => $item,
            'heldBack' => ! $staff && $finished && ! $shown,
            // The writer reads what others said once everything is closed, without their names, unless staff hide the grade.
            'assessments' => ($staff || $shown) && ! $submission->isExample()
                ? $submission->assessments()->with('scores', 'user')->get() : collect(),
            'canEvaluate' => $user->can('evaluate', $submission),
            'canAssess' => $user->can('assess', $submission),
            'canChange' => $user->can('update', $submission),
        ])->title($submission->title)->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function submission(): WorkshopSubmission
    {
        return WorkshopSubmission::where('activity_id', $this->activity->id)->findOrFail($this->submissionId)
            ->setRelation('activity', $this->activity)->setRelation('workshop', $this->activity->workshop);
    }

    private function marks(string|float|null $percent, ?GradeItem $item): string
    {
        return (string) Grading::points($percent === null ? null : (float) $percent, $item);
    }

    /** shortcut: percent keeps two decimals, so a maximum far above 100 can lose a few hundredths of a mark; widen the column if that matters. */
    private function percent(mixed $marks, ?GradeItem $item): ?float
    {
        return blank($marks) || $item === null ? null : round(100 * (float) $marks / (float) $item->max_points, 2);
    }
}
