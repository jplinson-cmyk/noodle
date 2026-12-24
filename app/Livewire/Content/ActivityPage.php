<?php

namespace App\Livewire\Content;

use App\Activities\ActivityTypes;
use App\Activities\MissingType;
use App\Assignments\Submissions;
use App\Audit\Audit;
use App\Completion\Completion;
use App\Content\Contents;
use App\Content\SubsectionType;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Personal\OwnDates;
use App\Settings\Settings;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The page around every activity; the type's own component goes inside it. */
class ActivityPage extends Component
{
    #[Locked]
    public Activity $activity;

    public function mount(Activity $activity): void
    {
        Gate::authorize('view', $activity);

        if ($activity->type === SubsectionType::KEY) {
            $this->redirect(route('courses.show', $activity->course).'#activity-'.$activity->id);

            return;
        }

        // Nothing was there to view, so this does not finish it.
        if (ActivityTypes::for($activity) instanceof MissingType) {
            return;
        }

        Completion::record($activity, Auth::user(), 'viewed');
        Audit::log('activity.viewed', $activity, $activity->course);
    }

    public function hydrate(): void
    {
        Gate::authorize('view', $this->activity);
    }

    public function toggleComplete(): void
    {
        Gate::authorize('complete', $this->activity);

        $this->isComplete()
            ? Completion::forget($this->activity, Auth::user())
            : Completion::record($this->activity, Auth::user(), 'manual');

        $this->dispatch('outline-changed')->to(CourseIndex::class);
    }

    public function render(): View
    {
        $user = Auth::user();
        $type = ActivityTypes::for($this->activity);
        $staff = $user->canMark($this->activity->course);
        $learner = $user->learnsIn($this->activity->course);
        $canEdit = $user->can('update', $this->activity);
        [$previous, $next] = Settings::get('linear_navigation') ? Contents::neighbours($this->activity, $user) : [null, null];

        return view('livewire.content.activity-page', [
            'activityType' => $type,
            'availability' => $this->activity->availability($user),
            'access' => $this->activity->access($user),
            'canEdit' => $canEdit,
            'previous' => $previous,
            'next' => $next,
            'canTick' => $user->can('complete', $this->activity),
            'complete' => $this->isComplete(),
            // In group work it is on the group's submission.
            'extension' => $learner && $this->activity->type === 'assignment' ? Submissions::current($this->activity, $user)?->extended_until : null,
            'learner' => $learner,
            // A student sees their own dates, as in the timeline.
            'dated' => $learner ? OwnDates::of($user)->apply(clone $this->activity) : $this->activity,
            'staff' => $staff,
            'staffLinks' => $staff ? $type->staffLinks($this->activity) : [],
        ])->title($this->activity->title)
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity, 'canEdit' => $canEdit]);
    }

    private function isComplete(): bool
    {
        return ActivityCompletion::where('activity_id', $this->activity->id)->where('user_id', Auth::id())->exists();
    }
}
