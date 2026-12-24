<?php

namespace Addons\Wordgames\Livewire;

use Addons\Wordgames\Words;
use App\Models\Activity;
use App\Models\Course;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** On the settings form: adds the words of a glossary to the list. It only fills the field; saving the form keeps them. */
class CopyWords extends Component
{
    #[Locked]
    public Course $course;

    public string $glossary = '';

    public function booted(): void
    {
        Gate::authorize('update', $this->course);
    }

    /** @return string the list with the new words in it */
    public function copy(string $list): string
    {
        $this->resetErrorBag();
        $activity = $this->glossaries()->find((int) $this->glossary)
            ?? throw ValidationException::withMessages(['glossary' => __('Choose a glossary.')]);
        [$list, $added] = Words::fromGlossary($list, $activity->id);

        Flux::toast(
            variant: $added ? 'success' : 'warning',
            text: $added ? trans_choice(':count word added to the list.|:count words added to the list.', $added) : __('This glossary has no other entries that fit.'),
        );

        return $list;
    }

    public function render(): View
    {
        return view('wordgames::livewire.copy-words', ['glossaries' => $this->glossaries()->get(['id', 'title'])]);
    }

    /** @return Builder<Activity> */
    private function glossaries(): Builder
    {
        return Activity::where('course_id', $this->course->id)->where('type', 'glossary')->orderBy('title')->orderBy('id');
    }
}
