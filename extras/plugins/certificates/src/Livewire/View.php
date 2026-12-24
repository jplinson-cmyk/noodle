<?php

namespace Addons\Certificates\Livewire;

use Addons\Certificates\Certificates;
use Addons\Certificates\Models\Certificate;
use Addons\Certificates\Models\Issued;
use App\Livewire\Content\CourseIndex;
use App\Models\Activity;
use Flux\Flux;
use Illuminate\Contracts\View\View as Page;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** Students get and open their certificate here. Staff see an example. */
class View extends Component
{
    #[Locked]
    public Activity $activity;

    public function claim(): void
    {
        Gate::authorize('participate', $this->activity);
        abort_unless(Certificates::earned($this->activity, Auth::user()), 403);

        Certificates::issue($this->activity, Auth::user());

        Flux::toast(variant: 'success', text: __('Your certificate is ready.'));
        // Shows the activity as done, and what opens in the course because of it.
        $this->js('$wire.$parent?.$refresh()');
        $this->dispatch('outline-changed')->to(CourseIndex::class);
    }

    public function render(): Page
    {
        Gate::authorize('view', $this->activity);

        $user = Auth::user();
        $staff = $user->canMark($this->activity->course);

        return view('certificates::livewire.view', [
            'issued' => Issued::where('activity_id', $this->activity->id)->where('user_id', $user->id)->first(),
            'learner' => $user->learnsIn($this->activity->course),
            'earned' => Certificates::earned($this->activity, $user),
            'open' => $user->can('participate', $this->activity),
            'certificate' => Certificate::of($this->activity),
            'example' => $staff ? Certificates::example($this->activity, $user) : null,
        ]);
    }
}
