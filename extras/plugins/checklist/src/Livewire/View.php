<?php

namespace Addons\Checklist\Livewire;

use Addons\Checklist\Checklists;
use App\Livewire\Content\CourseIndex;
use Illuminate\Contracts\View\View as Page;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Component;

/** The list on the activity page. A student ticks here when the teacher lets them; everybody else reads. */
class View extends Component
{
    use ShowsList;

    public function mount(): void
    {
        Gate::authorize('view', $this->activity);

        // Nothing tells this list when a linked activity is no longer done, so it looks again whenever its student opens it.
        if (Auth::user()->learnsIn($this->activity->course) && Checklists::settle($this->activity, Auth::user())) {
            $this->refreshPage();
        }
    }

    public function updatedTicked(mixed $on, ?string $item = null): void
    {
        Gate::authorize('participate', $this->activity);

        if (Checklists::tick($this->activity, (int) $item, Auth::user(), (bool) $on)) {
            $this->refreshPage();
        }
    }

    public function render(): Page
    {
        Gate::authorize('view', $this->activity);

        $user = Auth::user();

        return view('checklist::livewire.view', [
            ...$this->listOf($user, $user->can('participate', $this->activity) ? 'by_student' : null),
            'learner' => $user->learnsIn($this->activity->course),
        ]);
    }

    /** The page around this and the course index show whether the activity is done. */
    private function refreshPage(): void
    {
        $this->js('$wire.$parent?.$refresh()');
        $this->dispatch('outline-changed')->to(CourseIndex::class);
    }
}
