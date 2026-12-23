<?php

namespace App\Livewire\Resources;

use App\Groups\Groups;
use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Models\ChoiceAnswer;
use App\Resources\Answers;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Who picked what. Staff always see names here, whatever is published to students. */
class ChoiceResponses extends Component
{
    use PicksGroup;

    #[Locked]
    public Activity $activity;

    /** @var array<int, mixed> answer ids */
    public array $selected = [];

    public string $moveTo = '';

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'choice', 404);
        Gate::authorize('viewReports', $activity->course);
    }

    public function hydrate(): void
    {
        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
    }

    public function deleteSelected(): void
    {
        Gate::authorize('update', $this->activity);

        Answers::delete($this->activity, $this->selectedAnswers());

        $this->reset('selected');
    }

    public function moveSelected(): void
    {
        Gate::authorize('update', $this->activity);
        $this->validate(['moveTo' => ['required', 'integer']], attributes: ['moveTo' => __('option')]);

        Answers::move($this->activity, $this->selectedAnswers(), $this->activity->choice->options()->findOrFail((int) $this->moveTo));

        $this->reset('selected', 'moveTo');
    }

    public function render(): View
    {
        $group = $this->chosenGroup($this->activity);
        $answers = Answers::countable($this->activity, Auth::user(), $group)->with('user')->get()
            ->sortBy('user.name', SORT_NATURAL | SORT_FLAG_CASE)->groupBy('choice_option_id');

        return view('livewire.resources.choice-responses', [
            'options' => $this->activity->choice->options,
            'answers' => $answers,
            'people' => $answers->flatten(1)->unique('user_id')->count(),
            'missing' => Answers::missing($this->activity, Auth::user(), $group),
            'chosen' => $group,
            // With groups a limit counts for each group, so it says nothing about everyone together.
            'showLimits' => $this->activity->choice->limit_answers && ($group || Groups::mode($this->activity) === 'none'),
            'canChange' => Auth::user()->can('update', $this->activity),
        ])->title(__('Responses: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /**
     * Only answers to this choice that this person may see, whatever ids the browser sends.
     *
     * @return Builder<ChoiceAnswer>
     */
    private function selectedAnswers(): Builder
    {
        return Answers::countable($this->activity, Auth::user(), $this->chosenGroup($this->activity))
            ->whereKey(array_map(intval(...), array_filter($this->selected, is_scalar(...))));
    }
}
