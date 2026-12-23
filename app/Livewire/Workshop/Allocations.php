<?php

namespace App\Livewire\Workshop;

use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Workshop\Allocation;
use App\Workshop\Tasks;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** Who assesses whose work: by hand, at random, or at random once the submission deadline has passed. */
class Allocations extends Component
{
    use PicksGroup, WithPagination;

    public const METHODS = ['manual' => 'Manual allocation', 'random' => 'Random allocation', 'scheduled' => 'Scheduled allocation'];

    #[Locked]
    public Activity $activity;

    #[Url(except: 'manual')]
    public string $method = 'manual';

    public string $author = '';

    public string $reviewer = '';

    /** @var array<string, mixed> see Allocation::defaults() */
    public array $options = [];

    public bool $scheduled = false;

    public function mount(Activity $activity): void
    {
        abort_unless($activity->workshop !== null, 404);
        $this->staff();

        $this->scheduled = (bool) ($activity->workshop->scheduled_allocation['enabled'] ?? false);
        $this->updatedMethod();
    }

    /** The scheduled form starts with the saved plan, the random one with the defaults. */
    public function updatedMethod(): void
    {
        $plan = $this->method === 'scheduled' ? $this->activity->workshop->scheduled_allocation ?? [] : [];
        $this->options = array_intersect_key($plan, Allocation::defaults()) + Allocation::defaults();
    }

    public function hydrate(): void
    {
        $this->staff();
    }

    public function allocate(): void
    {
        $this->validate(['author' => ['required', 'integer'], 'reviewer' => ['required', 'integer']], ['required' => __('Choose a person.')]);

        $submission = $this->people($this->activity->workshop->submissions()->getQuery())->findOrFail((int) $this->author);
        $reviewer = $this->people(GradeBook::students($this->activity->course), 'users.id')->findOrFail((int) $this->reviewer);

        if ($submission->user_id === $reviewer->id && ! $this->activity->workshop->self_assessment) {
            throw ValidationException::withMessages(['reviewer' => __('Self-assessment is off in this workshop, so choose someone else.')]);
        }

        if (! Allocation::add($submission, $reviewer)) {
            throw ValidationException::withMessages(['reviewer' => __('This person already assesses that work.')]);
        }

        $this->reviewer = '';
        Flux::toast(variant: 'success', text: __('Allocated.'));
    }

    public function deallocate(int $assessmentId): void
    {
        $assessment = Tasks::assessments($this->activity->workshop)->with('submission.user')->findOrFail($assessmentId);
        abort_unless(Groups::reaches(Auth::user(), $assessment->submission->user, $this->activity), 404);

        Allocation::remove($assessment);
        Flux::toast(variant: 'success', text: __('Allocation removed.'));
    }

    public function allocateAtRandom(): void
    {
        $this->everyone();

        $result = Allocation::random($this->activity->workshop, $this->chosenOptions());
        $this->method = 'manual';

        Flux::toast(variant: $result['missing'] ? 'warning' : 'success', text: $this->outcome($result));
    }

    public function schedule(): void
    {
        $this->everyone();
        $options = $this->chosenOptions();

        if ($this->scheduled && ! $this->activity->due_at) {
            throw ValidationException::withMessages(['scheduled' => __('Set a due date for submissions first.')]);
        }

        // Saving it again makes it run again after the deadline.
        $this->activity->workshop->update(['scheduled_allocation' => $this->scheduled ? ['enabled' => true] + $options : null]);
        Flux::toast(variant: 'success', text: __('Saved.'));
    }

    public function render(): View
    {
        $workshop = $this->activity->workshop;
        $reachesAll = Groups::visibleTo(Auth::user(), $this->activity) === null;

        // The address can ask for a way that does not exist or that this person may not use.
        if (! $reachesAll || ! isset(self::METHODS[$this->method])) {
            $this->method = 'manual';
        }

        $manual = $this->method === 'manual';
        $students = $manual ? $this->limitToGroup(GradeBook::students($this->activity->course), $this->activity, 'users.id')->paginate(25) : null;
        $ids = $students?->modelKeys() ?? [];

        return view('livewire.workshop.allocations', [
            'workshop' => $workshop,
            'students' => $students,
            'work' => $manual ? $workshop->submissions()->whereIn('user_id', $ids)->with('assessments.user')->get()->keyBy('user_id') : collect(),
            'given' => $manual ? Tasks::assessments($workshop)->whereIn('user_id', $ids)->with('submission.user')->orderBy('id')->get()->groupBy('user_id') : collect(),
            'authors' => $manual ? $this->people($workshop->submissions()->getQuery())->with('user:id,name')->get()->sortBy('user.name', SORT_NATURAL | SORT_FLAG_CASE) : collect(),
            'reviewers' => $manual ? $this->people(GradeBook::students($this->activity->course), 'users.id')->get(['id', 'name']) : collect(),
            'reachesAll' => $reachesAll,
            'groupMode' => Groups::mode($this->activity),
            'plan' => $workshop->scheduled_allocation,
            'outcome' => isset($workshop->scheduled_allocation['result']) ? $this->outcome($workshop->scheduled_allocation['result']) : null,
        ])->title(__('Submissions allocation: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function staff(): void
    {
        Gate::authorize('view', $this->activity);
        Gate::authorize('viewGradebook', $this->activity->course);
    }

    /** Random allocation touches everyone, so it is not for staff who only reach some groups. */
    private function everyone(): void
    {
        abort_unless(Groups::visibleTo(Auth::user(), $this->activity) === null, 403);
    }

    private function people(Builder $query, string $column = 'user_id'): Builder
    {
        return Groups::limit($query, Auth::user(), $this->activity, null, $column);
    }

    /** @return array<string, mixed> */
    private function chosenOptions(): array
    {
        $valid = $this->validate([
            'options.per' => ['required', Rule::in(['submission', 'reviewer'])],
            'options.count' => ['required', 'integer', 'between:1,30'],
            ...array_fill_keys(['options.other_groups', 'options.replace', 'options.without_submission', 'options.self'], ['required', 'boolean']),
        ], attributes: ['options.count' => __('number of reviews')])['options'];

        return ['count' => (int) $valid['count']] + $valid;
    }

    /** @param  array{added: int, missing: int}  $result */
    private function outcome(array $result): string
    {
        return trans_choice('{0}Nothing new was allocated.|{1}1 allocation added.|[2,*]:count allocations added.', $result['added'])
            .($result['missing'] ? ' '.trans_choice('{1}No one could be found for 1 review.|[2,*]No one could be found for :count reviews.', $result['missing']) : '');
    }
}
