<?php

namespace App\Livewire\Quizzes\Taking;

use App\Enums\AttemptStatus;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\QuizAttempt;
use App\Quizzes\AttemptGrader;
use App\Quizzes\AttemptQuestions;
use App\Quizzes\Attempts;
use App\Quizzes\Taking\Limits;
use App\Quizzes\Taking\Progress;
use App\Quizzes\Taking\Shown;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The part of the activity page that belongs to a quiz: rules, start or continue, past results. */
class QuizHome extends Component
{
    #[Locked]
    public Activity $activity;

    public string $password = '';

    public function mount(Activity $activity): void
    {
        $this->activity = $activity;

        Attempts::current($activity, Auth::user()); // closes one whose time is up
    }

    public function start(): void
    {
        [$password, $this->password] = [$this->password, ''];
        $this->resetErrorBag();

        $this->redirectRoute('quizzes.attempt', Attempts::start($this->activity, Auth::user(), $password));
    }

    public function render(): View
    {
        Gate::authorize('view', $this->activity);

        $user = Auth::user();
        $quiz = $this->activity->quiz;
        $staff = $user->canMark($this->activity->course);

        $attempts = $this->activity->attempts()->whereBelongsTo($user)
            ->withSum('answers', 'points')
            ->withSum('answers', 'max_points')
            ->orderBy('number')
            ->get()
            ->each(fn (QuizAttempt $attempt) => $attempt->setRelation('activity', $this->activity)->setRelation('user', $user));

        $open = $attempts->firstWhere('status', AttemptStatus::InProgress);
        $finished = $attempts->where('status', '!=', AttemptStatus::InProgress);
        $shown = $attempts->mapWithKeys(fn (QuizAttempt $attempt) => [$attempt->id => Shown::to($user, $attempt)]);
        $share = AttemptGrader::share($finished->values(), $quiz->grading_method);
        $canTake = Gate::allows('attempt', $this->activity);

        return view('livewire.quizzes.taking.quiz-home', [
            'quiz' => $quiz,
            'limits' => Limits::for($this->activity, $user),
            'staff' => $staff,
            'attemptCount' => $staff ? Groups::limit($this->activity->attempts()->getQuery(), $user, $this->activity)->count() : null,
            'problem' => $staff ? AttemptQuestions::problem($this->activity) : null,
            // Students may check answers, but the review grid shows them nothing when they do.
            'silentCheck' => $staff && ! $quiz->behaviour->isDeferred() && ! in_array(true, Arr::except($quiz->review['during'] ?? [], 'attempt'), true),
            'attempts' => $attempts->reverse(),
            'shown' => $shown,
            'open' => $open,
            'canTake' => $canTake,
            'refusal' => $canTake && ! $open ? Attempts::refusal($this->activity, $user, $attempts) : null,
            'maximum' => (float) $this->activity->gradeItem?->max_points,
            'passMark' => $this->activity->gradeItem?->pass_points,
            // Only while every attempt shows its marks, or the grade would give away the hidden one.
            'share' => $finished->every(fn (QuizAttempt $attempt) => $shown[$attempt->id]['marks']) ? $share : null,
            'overall' => $finished->every(fn (QuizAttempt $attempt) => $shown[$attempt->id]['overall']) ? Progress::overallFeedback($quiz, $share) : null,
        ]);
    }
}
