<?php

namespace App\Livewire\Lesson;

use App\Groups\Groups;
use App\Lesson\Attempts;
use App\Models\Activity;
use App\Models\LessonAttempt;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** What one person answered: for staff, and for the student when the lesson allows looking back. */
class ShowAttempt extends Component
{
    #[Locked]
    public Activity $activity;

    #[Locked]
    public int $attemptId;

    public function mount(Activity $activity, string $attempt): void
    {
        abort_unless($activity->type === 'lesson', 404);
        $this->attemptId = (int) $attempt;
    }

    public function render(): View
    {
        Gate::authorize('view', $this->activity);
        $user = Auth::user();
        $attempt = LessonAttempt::where('activity_id', $this->activity->id)->where('is_preview', false)->with('user')
            ->findOrFail($this->attemptId)->setRelation('activity', $this->activity);
        $staff = $user->canMark($this->activity->course);

        if ($staff) {
            abort_unless(Groups::reaches($user, $attempt->user, $this->activity), 404);
        } else {
            abort_unless($attempt->user_id === $user->id, 404);
            abort_unless($this->activity->lesson->allows_review && $attempt->finished_at, 403);
        }

        return view('livewire.lesson.show-attempt', [
            'attempt' => $attempt,
            'staff' => $staff,
            'showsScore' => $staff || Attempts::showsScore($this->activity, $attempt->user),
            'tries' => $attempt->answers()->whereNotNull('max_points')->with('page')->get()->groupBy('lesson_page_id'),
        ])->title(__('Attempt :n', ['n' => $attempt->number]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }
}
