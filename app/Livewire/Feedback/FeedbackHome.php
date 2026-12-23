<?php

namespace App\Livewire\Feedback;

use App\Feedback\Analysis;
use App\Feedback\Questions;
use App\Feedback\Responses;
use App\Models\Activity;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** What people see on the page of a survey before they answer it. */
class FeedbackHome extends Component
{
    #[Locked]
    public Activity $activity;

    public function render(): View
    {
        Gate::authorize('view', $this->activity);

        $user = Auth::user();
        $answered = Responses::hasAnswered($this->activity, $user);
        $staff = $user->canMark($this->activity->course);

        return view('livewire.feedback.feedback-home', [
            'feedback' => $this->activity->feedback,
            'questions' => $questions = $this->activity->feedback->items()->whereIn('type', Questions::ASKED)->count(),
            'responses' => $staff ? Analysis::responses($this->activity, $user)->count() : null,
            'closed' => Analysis::isClosedTo($this->activity, $user),
            'staff' => $staff,
            'answered' => $answered,
            'canAnswer' => $questions > 0 && Gate::allows('participate', $this->activity)
                && (! $answered || $this->activity->feedback->allows_many),
            'canAnalyse' => $answered && $this->activity->feedback->shows_analysis,
        ]);
    }
}
