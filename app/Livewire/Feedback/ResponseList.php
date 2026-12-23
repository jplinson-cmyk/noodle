<?php

namespace App\Livewire\Feedback;

use App\Feedback\Analysis;
use App\Feedback\Questions;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\Activity;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

class ResponseList extends Component
{
    use WithPagination;

    #[Locked]
    public Activity $activity;

    /** The other half of this page: students who have not answered. Only when names are recorded. */
    #[Url]
    public bool $waiting = false;

    public function booted(): void
    {
        abort_unless($this->activity->type === 'feedback', 404);
        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
    }

    public function render(): View
    {
        $feedback = $this->activity->feedback;
        $waiting = $this->waiting && ! $feedback->is_anonymous;

        return view('livewire.feedback.response-list', [
            'feedback' => $feedback,
            'showWaiting' => $waiting,
            'closed' => Analysis::isClosedTo($this->activity, Auth::user()),
            'items' => $waiting ? collect() : $feedback->items->whereIn('type', [...Questions::ASKED, 'information'])->values(),
            'rows' => $waiting
                ? Groups::limit(GradeBook::students($this->activity->course), Auth::user(), $this->activity, column: 'users.id')
                    ->whereNotIn('users.id', DB::table('feedback_respondents')->where('activity_id', $this->activity->id)->select('user_id'))
                    ->paginate(30)
                : Analysis::responses($this->activity, Auth::user())->with(['user:id,name', 'answers'])->orderBy('number')->paginate(30),
        ])->title(__('Responses'))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }
}
