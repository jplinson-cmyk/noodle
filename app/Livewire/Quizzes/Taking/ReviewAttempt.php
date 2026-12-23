<?php

namespace App\Livewire\Quizzes\Taking;

use App\Enums\AttemptStatus;
use App\Models\QuizAttempt;
use App\Quizzes\Attempts;
use App\Quizzes\Reports\MarkAnswer;
use App\Quizzes\Taking\Limits;
use App\Quizzes\Taking\Progress;
use App\Quizzes\Taking\Shown;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** A finished attempt, with as much of it as the review grid shows this person now. */
class ReviewAttempt extends Component
{
    #[Locked]
    public QuizAttempt $attempt;

    /** One page at a time, or everything on one page. */
    #[Locked]
    public bool $paged = false;

    #[Locked]
    public int $page = 1;

    /** The answer whose comment and mark are open, for staff. */
    #[Locked]
    public ?int $marking = null;

    public string $points = '';

    public string $comment = '';

    public function mount(QuizAttempt $attempt): void
    {
        Gate::authorize('view', $attempt);
        Attempts::ended($attempt);

        $this->attempt = $attempt;
    }

    public function switchPaging(): void
    {
        $this->paged = ! $this->paged;
        $this->page = 1;
    }

    public function goTo(int $page): void
    {
        $this->page = $page;
        $this->dispatch('page-shown');
    }

    public function openMark(int $id): void
    {
        Gate::authorize('mark', $this->attempt);

        $answer = $this->attempt->answers()->findOrFail($id);

        $this->resetErrorBag();
        $this->marking = $answer->id;
        $this->points = MarkAnswer::shown($answer->points);
        $this->comment = (string) $answer->feedback;

        Flux::modal('mark-answer')->show();
    }

    public function saveMark(MarkAnswer $mark): void
    {
        Gate::authorize('mark', $this->attempt);

        $answer = $this->attempt->answers()->findOrFail($this->marking);
        $this->validate(['points' => MarkAnswer::rules($answer), 'comment' => ['nullable', 'string', 'max:10000']]);

        $mark($answer, $this->points, $this->comment, Auth::user());
        $this->attempt->refresh();

        Flux::modal('mark-answer')->close();
        Flux::toast(__('Mark saved.'));
    }

    public function render(): View
    {
        Gate::authorize('review', $this->attempt);

        $activity = $this->attempt->activity;
        $answers = $this->attempt->answers()->with('marker')->get();
        $pages = $answers->pluck('page')->unique()->sort()->values();
        $this->page = max(1, min($this->page, $pages->count()));
        $limits = Limits::for($activity, $this->attempt->user);
        $show = Shown::to(Auth::user(), $this->attempt);
        $total = (float) $answers->sum('max_points');
        $share = $this->attempt->status === AttemptStatus::Graded && $total > 0 ? (float) $answers->sum('points') / $total : null;

        return view('livewire.quizzes.taking.review-attempt', [
            'activity' => $activity,
            'quiz' => $activity->quiz,
            'answers' => $answers,
            'pages' => $pages,
            'visible' => $this->paged ? $answers->where('page', $pages[$this->page - 1] ?? 1) : $answers,
            'numbers' => Progress::numbers($answers),
            'show' => $show,
            'share' => $share,
            'total' => $total,
            'maximum' => (float) $activity->gradeItem?->max_points,
            'overall' => $show['overall'] ? Progress::overallFeedback($activity->quiz, $share) : null,
            'overLimit' => $limits->minutes && $this->attempt->submitted_at?->gt($this->attempt->started_at->copy()->addMinutes($limits->minutes)),
            'late' => $limits->dueAt && $this->attempt->submitted_at?->gt($limits->dueAt),
            'mine' => $this->attempt->user_id === Auth::id(),
            'canMark' => Gate::allows('mark', $this->attempt) && in_array($this->attempt->status, [AttemptStatus::Submitted, AttemptStatus::Graded], true),
        ])->title(__('Review: :quiz', ['quiz' => $activity->title]))->layoutData(['course' => $activity->course, 'activity' => $activity]);
    }
}
