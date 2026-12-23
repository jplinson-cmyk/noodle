<?php

namespace App\Livewire\Quizzes\Taking;

use App\Models\QuizAttempt;
use App\Quizzes\Attempts;
use App\Quizzes\Taking\Progress;
use App\Quizzes\Taking\Shown;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Component;

/** The last look before submitting: every question with its status. */
class AttemptSummary extends Component
{
    use RunsAttempt;

    public function mount(QuizAttempt $attempt): void
    {
        Gate::authorize('view', $attempt);

        $this->attempt = $attempt;

        if (! $this->isOver()) {
            Gate::authorize('submit', $attempt);
        }
    }

    public function render(): View
    {
        return view('livewire.quizzes.taking.attempt-summary', [
            ...$this->clock(),
            'quiz' => $this->attempt->activity->quiz,
            'show' => Shown::to(Auth::user(), $this->attempt),
            'numbers' => Progress::numbers($this->answers),
            'late' => Attempts::late($this->attempt),
            'deadline' => Attempts::deadline($this->attempt),
            'sequential' => $this->attempt->activity->quiz->navigation === 'sequential',
        ])->title(__('Summary of attempt'))->layoutData($this->around());
    }
}
