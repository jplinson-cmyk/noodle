<?php

namespace App\Livewire\Quizzes\Authoring;

use App\Enums\AttemptStatus;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\QuizAttempt;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

#[Title('Quiz attempts')]
class AttemptList extends Component
{
    use WithPagination;

    #[Locked]
    public Activity $activity;

    #[Url]
    public string $status = '';

    /** Runs after mount and before every action. */
    public function booted(): void
    {
        abort_unless($this->activity->type === 'quiz', 404);

        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
    }

    public function updatedStatus(): void
    {
        $this->resetPage();
    }

    public function render(): View
    {
        $status = AttemptStatus::tryFrom($this->status);

        return view('livewire.quizzes.authoring.attempt-list', [
            'statuses' => ['submitted' => 'Needs marking', 'graded' => 'Marked', 'in_progress' => 'In progress', 'abandoned' => 'Never submitted'],
            'attempts' => Groups::limit(QuizAttempt::where('activity_id', $this->activity->id), Auth::user(), $this->activity)
                ->with('user')
                ->withSum('answers', 'points')
                ->withSum('answers', 'max_points')
                ->when($status, fn ($query) => $query->where('status', $status))
                ->latest('started_at')
                ->latest('id')
                ->paginate(25),
        ]);
    }
}
