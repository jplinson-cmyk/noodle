<?php

namespace Addons\Groupchoice\Livewire;

use Addons\Groupchoice\Choices;
use App\Completion\Completion;
use App\Enums\CompletionRule;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Livewire\Content\CourseIndex;
use App\Models\Activity;
use Flux\Flux;
use Illuminate\Contracts\View\View as Page;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The groups and their free places. Students choose here. Staff see the same without the buttons. */
class View extends Component
{
    #[Locked]
    public Activity $activity;

    public function mount(): void
    {
        Gate::authorize('view', $this->activity);

        // Somebody who was put in a group on another page has nothing left to choose.
        if ($this->activity->completion_rule === CompletionRule::Submitted
            && Auth::user()->learnsIn($this->activity->course)
            && $this->activity->completions()->where('user_id', Auth::id())->doesntExist()
            && Choices::of(Auth::user(), Choices::options($this->activity))->isNotEmpty()) {
            Completion::record($this->activity, Auth::user(), 'submitted');
            $this->refreshPage();
        }
    }

    public function choose(int $option): void
    {
        Gate::authorize('participate', $this->activity);
        $this->resetValidation();

        Choices::choose($this->activity, Auth::user(), $option);

        Flux::toast(variant: 'success', text: __('Your choice has been saved.'));
        $this->refreshPage();
    }

    public function leave(): void
    {
        Gate::authorize('participate', $this->activity);
        abort_unless(Choices::settings($this->activity)->may_change, 403);
        $this->resetValidation();

        Choices::move($this->activity, new Collection([Auth::user()]), null);

        Flux::toast(text: __('You are not in a group now.'));
        $this->refreshPage();
    }

    public function render(): Page
    {
        Gate::authorize('view', $this->activity);

        $user = Auth::user();
        $course = $this->activity->course;
        $staff = $user->canMark($course);
        $learner = $user->learnsIn($course);
        $settings = Choices::settings($this->activity);
        $options = Choices::options($this->activity);
        // Staff can be in a group too, but they do not choose.
        $mine = $learner ? Choices::of($user, $options) : new Collection;

        return view('groupchoice::livewire.view', [
            'options' => $options,
            'mine' => $mine,
            'learner' => $learner,
            'staff' => $staff,
            'mayChange' => $settings->may_change,
            'canChoose' => $user->can('participate', $this->activity) && ($mine->isEmpty() || $settings->may_change),
            // Guests read along without being in the course, so they get no names.
            'names' => $settings->shows === 'names' && ($learner || $staff) ? Choices::names($this->activity, $user, $options) : [],
            'waiting' => $staff ? Groups::limit(GradeBook::students($course), $user, $this->activity, column: 'users.id')
                ->whereNotIn('users.id', DB::table('group_members')->whereIn('group_id', $options->pluck('group_id'))->select('user_id'))->count() : null,
        ]);
    }

    /** Shows the activity as done, and what opens in the course for members of the new group. */
    private function refreshPage(): void
    {
        $this->js('$wire.$parent?.$refresh()');
        $this->dispatch('outline-changed')->to(CourseIndex::class);
    }
}
