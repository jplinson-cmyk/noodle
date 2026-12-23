<?php

namespace App\Livewire\Quizzes\Taking;

use App\Enums\AttemptStatus;
use App\Models\QuizAnswer;
use App\Models\QuizAttempt;
use App\Quizzes\Attempts;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Computed;
use Livewire\Attributes\Locked;

/** What the attempt pages and the summary share: who may be here, the clock, and the ways out. */
trait RunsAttempt
{
    #[Locked]
    public QuizAttempt $attempt;

    public function hydrate(): void
    {
        Gate::authorize('view', $this->attempt);
    }

    /**
     * In the order shown. The answer keys are never loaded here, so they cannot leave the server by accident.
     *
     * @return Collection<int, QuizAnswer>
     */
    #[Computed]
    public function answers(): Collection
    {
        return $this->attempt->answers()->get([
            'id', 'quiz_attempt_id', 'position', 'page', 'heading', 'question', 'max_points', 'points', 'response', 'flagged', 'tries', 'state',
        ]);
    }

    /**
     * The page numbers of this attempt, without gaps: page 1 of the screen is the first of these.
     *
     * @return array<int, int>
     */
    #[Computed]
    public function pages(): array
    {
        return $this->answers->pluck('page')->unique()->sort()->values()->all();
    }

    /** "Submit all and finish". */
    public function submit(): void
    {
        if ($this->isOver()) {
            return;
        }

        Gate::authorize('submit', $this->attempt);
        Attempts::submit($this->attempt);

        $this->leave(__('Your answers were submitted.'));
    }

    /** The countdown reached zero. */
    public function timeUp(): void
    {
        if ($this->isOver()) {
            return;
        }

        if ($this->attempt->activity->quiz->time_expiry_action !== 'submit') {
            $this->redirectRoute(Attempts::late($this->attempt) ? 'quizzes.summary' : 'quizzes.attempt', $this->attempt);

            return;
        }

        // The browser counts to 2 seconds before the end, so what was typed last is already saved.
        if (Attempts::endsAt($this->attempt)?->isAfter(now()->addSeconds(5)) ?? true) {
            $this->redirectRoute('quizzes.attempt', $this->attempt); // the end moved: show the new time

            return;
        }

        Gate::authorize('submit', $this->attempt);
        Attempts::submit($this->attempt);

        $this->leave(__('Time is up. Your saved answers were submitted.'));
    }

    /** True when the attempt has ended, and the person is on their way to another page. */
    protected function isOver(): bool
    {
        $wasOpen = $this->attempt->status === AttemptStatus::InProgress;

        if (! Attempts::ended($this->attempt)) {
            return false;
        }

        $this->leave(match (true) {
            $this->attempt->status === AttemptStatus::Abandoned => __('Time ran out before you submitted, so this attempt does not count.'),
            $wasOpen => __('Time is up. Your saved answers were submitted.'),
            default => __('This attempt has ended. The answers saved before then were submitted.'),
        });

        return true;
    }

    /** @return array{endsAt: mixed, secondsLeft: ?int} */
    protected function clock(): array
    {
        $end = Attempts::late($this->attempt) ? null : Attempts::endsAt($this->attempt);
        // A countdown helps in the last day. Before that, the date says more than hundreds of hours.
        $counting = $end?->lte(now()->addDay());
        // Where time running out submits, stop a little early, so the last words typed arrive in time to be saved.
        $margin = $this->attempt->activity->quiz->time_expiry_action === 'submit' ? 2 : -1;

        return [
            'endsAt' => $counting ? null : $end,
            'secondsLeft' => $counting ? max(0, (int) now()->diffInSeconds($end) - $margin) : null,
        ];
    }

    /** @return array<string, mixed> for the layout */
    protected function around(): array
    {
        return ['course' => $this->attempt->activity->course, 'activity' => $this->attempt->activity];
    }

    /** To the review if it is open to this person now, otherwise to the quiz page. */
    protected function leave(string $message): void
    {
        session()->flash('quiz-status', $message);

        $this->redirect(Gate::allows('review', $this->attempt) && $this->attempt->status !== AttemptStatus::Abandoned
            ? route('quizzes.review', $this->attempt)
            : route('activities.show', $this->attempt->activity_id));
    }
}
