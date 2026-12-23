<?php

namespace App\Livewire\Resources;

use App\Models\Activity;
use App\Models\ChoiceOption;
use App\Resources\Answers;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The question and its options. The question itself is the activity's description, shown above this. */
class ChoiceView extends Component
{
    #[Locked]
    public Activity $activity;

    /** Option ids: a list when several may be picked, otherwise one. */
    public mixed $picked = null;

    public function mount(): void
    {
        $this->fillPicked();
    }

    public function savePick(): void
    {
        Gate::authorize('participate', $this->activity);
        $this->resetValidation();

        $ids = array_map(intval(...), array_filter(Arr::wrap($this->picked), is_scalar(...)));
        Answers::save($this->activity, Auth::user(), array_values($ids));

        Flux::toast(variant: 'success', text: __('Your choice has been saved.'));
        $this->refreshPage();
    }

    public function removePick(): void
    {
        Gate::authorize('participate', $this->activity);
        abort_unless($this->activity->choice->allow_update, 403);

        Answers::delete($this->activity, $this->activity->choice->answers()->getQuery()->where('user_id', Auth::id()));
        $this->fillPicked();
        Flux::modal('remove-choice')->close();
        $this->refreshPage();
    }

    public function render(): View
    {
        Gate::authorize('view', $this->activity);

        $user = Auth::user();
        $choice = $this->activity->choice;
        $staff = $user->canMark($this->activity->course);
        $options = $choice->options()->get();
        $mine = $this->mine();
        $answered = $mine !== [];

        $published = match ($choice->publish) {
            'always' => true,
            'answered' => $answered,
            'closed' => (bool) $this->activity->closes_at?->isPast(),
            default => false,
        };

        return view('livewire.resources.choice-view', [
            'choice' => $choice,
            'options' => $options,
            'full' => array_diff(Answers::fullFor($this->activity, $user), $mine),
            'selection' => $options->whereIn('id', $mine)->pluck('text'),
            'learner' => $user->learnsIn($this->activity->course),
            'canAnswer' => $user->can('participate', $this->activity) && (! $answered || $choice->allow_update),
            'answered' => $answered,
            'staff' => $staff,
            'responses' => $staff ? Answers::countable($this->activity, $user)->distinct()->count('user_id') : null,
            'results' => $published ? $this->results($options) : null,
            'missing' => $published && $choice->show_unanswered ? Answers::missing($this->activity, $user) : null,
        ]);
    }

    /**
     * Counts, and names only when the choice publishes them.
     *
     * @param  iterable<ChoiceOption>  $options
     * @return array{people: int, rows: list<array{text: string, count: int, percent: int, names: list<string>}>}
     */
    private function results(iterable $options): array
    {
        $names = $this->activity->choice->show_names;
        $answers = Answers::countable($this->activity, Auth::user())->when($names, fn ($query) => $query->with('user'))->get();
        $people = $answers->unique('user_id')->count();
        $byOption = $answers->groupBy('choice_option_id');

        return ['people' => $people, 'rows' => collect($options)->map(function (ChoiceOption $option) use ($byOption, $people, $names) {
            $own = $byOption->get($option->id, collect());

            return [
                'text' => $option->text,
                'count' => $own->count(),
                'percent' => $people ? (int) round(100 * $own->count() / $people) : 0,
                'names' => $names ? $own->pluck('user.name')->sort(SORT_NATURAL | SORT_FLAG_CASE)->values()->all() : [],
            ];
        })->all()];
    }

    /** The page around this shows whether the activity is done. */
    private function refreshPage(): void
    {
        $this->js('$wire.$parent?.$refresh()');
    }

    /** @return list<int> */
    private function mine(): array
    {
        return $this->activity->choice->answers()->where('user_id', Auth::id())->pluck('choice_option_id')->all();
    }

    private function fillPicked(): void
    {
        $mine = array_map(strval(...), $this->mine());

        $this->picked = $this->activity->choice->multiple ? $mine : ($mine[0] ?? '');
    }
}
