<?php

namespace App\Livewire\Workshop;

use App\Enums\WorkshopPhase;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Models\User;
use App\Models\Workshop;
use App\Models\WorkshopSubmission;
use App\Workshop\Grading;
use App\Workshop\Phases;
use App\Workshop\Submissions;
use App\Workshop\Tasks;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** The workshop on the activity page: the phase planner, then what this person needs in the current phase. */
class WorkshopHome extends Component
{
    use PicksGroup, WithPagination;

    #[Locked]
    public Activity $activity;

    public int|string $strictness = 3;

    public function mount(): void
    {
        abort_unless($this->activity->workshop !== null, 404);
        Gate::authorize('view', $this->activity);

        Phases::catchUp($this->activity->workshop);
        $this->strictness = $this->activity->workshop->strictness;
    }

    public function hydrate(): void
    {
        Gate::authorize('view', $this->activity);
    }

    public function changePhase(string $phase): void
    {
        abort_unless($this->runsAll(), 403);
        $to = WorkshopPhase::tryFrom($phase) ?? abort(404);

        if ($to === WorkshopPhase::Assessment && ! Grading::formReady($this->activity->workshop)) {
            $this->addError('phase', __('Nobody can assess yet: finish the assessment form first. It must fit the grading strategy.'));

            return;
        }

        Phases::change($this->activity->workshop, $to);
        Flux::toast(variant: 'success', text: __('Current phase: :phase', ['phase' => $to->label()]));
    }

    public function calculate(): void
    {
        abort_unless($this->runsAll(), 403);
        abort_unless($this->activity->workshop->phase === WorkshopPhase::Evaluation, 403);
        $this->validate(['strictness' => ['required', 'integer', Rule::in(array_keys(Grading::STRICTNESS))]]);

        $this->activity->workshop->update(['strictness' => (int) $this->strictness]);
        Grading::calculate($this->activity->workshop);
        Flux::toast(variant: 'success', text: __('Grades calculated.'));
    }

    public function render(): View
    {
        $user = Auth::user();
        $workshop = $this->activity->workshop->setRelation('activity', $this->activity);
        $staff = $user->canMark($this->activity->course);

        return view('livewire.workshop.workshop-home', [
            'workshop' => $workshop,
            'staff' => $staff,
            'runsAll' => $this->runsAll(),
            'canEdit' => $user->can('update', $this->activity),
            'tasks' => $staff ? Tasks::forStaff($workshop, $user) : Tasks::forStudent($workshop, $user),
            'item' => GradeBook::itemFor($this->activity),
            'examples' => $workshop->examples_mode === 'off' || (! $staff && $workshop->phase === WorkshopPhase::Setup) ? collect()
                : $workshop->examples()->with(['assessments' => fn ($query) => $query
                    ->where(fn (Builder $either) => $either->where('weight', '>', 0)->orWhere('user_id', $user->id))])->get(),
            ...$staff ? $this->report() : $this->own($workshop, $user),
            'published' => $workshop->phase === WorkshopPhase::Closed ? $this->published($user) : collect(),
        ]);
    }

    /** Phases and grades concern everyone, so they are not for staff who only reach some groups. */
    private function runsAll(): bool
    {
        return Gate::allows('viewGradebook', $this->activity->course) && Groups::visibleTo(Auth::user(), $this->activity) === null;
    }

    /** @return array<string, mixed> one page of students with everything they received and gave */
    private function report(): array
    {
        $students = $this->limitToGroup(GradeBook::students($this->activity->course), $this->activity, 'users.id')->paginate(25);
        $ids = $students->modelKeys();

        return [
            'students' => $students,
            'work' => $this->activity->workshop->submissions()->whereIn('user_id', $ids)->with('assessments.user')->get()->keyBy('user_id'),
            'given' => Tasks::assessments($this->activity->workshop)->whereIn('user_id', $ids)->with('submission.user')->orderBy('id')->get()->groupBy('user_id'),
            'assessing' => Grading::assessingPercents($this->activity->workshop, $ids),
        ];
    }

    /** @return array<string, mixed> a student's own work and what they are asked to assess */
    private function own(Workshop $workshop, User $user): array
    {
        $submission = Submissions::own($this->activity, $user)?->setRelation('activity', $this->activity)->setRelation('workshop', $workshop);
        $closed = $workshop->phase === WorkshopPhase::Closed;

        return [
            'submission' => $submission?->load('files'),
            'canSubmit' => $user->can('create', [WorkshopSubmission::class, $this->activity]),
            'canChange' => $submission !== null && $user->can('update', $submission),
            'toAssess' => in_array($workshop->phase, [WorkshopPhase::Setup, WorkshopPhase::Submission], true) ? collect()
                : Tasks::assessments($workshop)->where('user_id', $user->id)->with('submission.user')->orderBy('id')->get(),
            'marks' => $closed ? $this->marks($workshop, $user) : [],
        ];
    }

    /**
     * Straight from the gradebook, so a mark that staff changed or hid there is the same here.
     *
     * @return list<array{label: string, points: float, max: float, feedback: ?string}>
     */
    private function marks(Workshop $workshop, User $user): array
    {
        $marks = [];

        foreach (array_filter([__('Grade for submission') => GradeBook::itemFor($this->activity), __('Grade for assessment') => $workshop->assessmentItem]) as $label => $item) {
            $grade = $item->is_visible ? $item->grades()->where('user_id', $user->id)->where('is_hidden', false)->whereNotNull('points')->first() : null;

            if ($grade) {
                $marks[] = ['label' => $label, 'points' => (float) $grade->points, 'max' => (float) $item->max_points, 'feedback' => $grade->feedback];
            }
        }

        return $marks;
    }

    /**
     * Work staff chose to show to everyone, once the workshop is closed.
     *
     * @return Collection<int, WorkshopSubmission>
     */
    private function published(User $user): Collection
    {
        return Groups::limit(WorkshopSubmission::query()->where('activity_id', $this->activity->id)->where('is_published', true)->where('example_number', 0), $user, $this->activity)
            ->with('user')->orderBy('title')->get();
    }
}
