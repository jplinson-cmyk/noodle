<?php

namespace App\Livewire\Feedback;

use App\Feedback\Analysis;
use App\Feedback\Responses;
use App\Groups\Groups;
use App\Models\Activity;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;

/** The answers counted. Students see it after they answer, if the teacher allows it. */
class AnalysisPage extends Component
{
    #[Locked]
    public Activity $activity;

    #[Url]
    public string $group = '';

    public function booted(): void
    {
        abort_unless($this->activity->type === 'feedback', 404);
        Gate::authorize('view', $this->activity);

        abort_unless($this->isStaff() || ($this->activity->feedback->shows_analysis
            && Responses::hasAnswered($this->activity, Auth::user())), 403);
    }

    public function render(): View
    {
        $staff = $this->isStaff();
        $responses = Analysis::responses($this->activity, Auth::user(), $staff && ctype_digit($this->group) ? (int) $this->group : null);

        return view('livewire.feedback.analysis-page', [
            'count' => $responses->count(),
            'questions' => Analysis::of($this->activity->feedback->items, $responses),
            'numbered' => $this->activity->feedback->numbers_questions,
            'staff' => $staff,
            'closed' => Analysis::isClosedTo($this->activity, Auth::user()),
            // Nobody can tell which group an anonymous answer came from.
            'groups' => $staff && ! $this->activity->feedback->is_anonymous ? Groups::choices(Auth::user(), $this->activity) : collect(),
        ])->title(__('Analysis'))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    private function isStaff(): bool
    {
        return Auth::user()->canMark($this->activity->course);
    }
}
