<?php

namespace Addons\Checklist\Livewire;

use Addons\Checklist\Checklists;
use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\User;
use Illuminate\Contracts\View\View as Page;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** The list of one student, for staff. */
class Student extends Component
{
    use ShowsList;

    #[Locked]
    public User $user;

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'checklist', 404);
    }

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
        abort_unless(Groups::reaches(Auth::user(), $this->user, $this->activity)
            && GradeBook::students($this->activity->course)->whereKey($this->user->id)->exists(), 404);
    }

    public function updatedTicked(mixed $on, ?string $item = null): void
    {
        Checklists::tick($this->activity, (int) $item, $this->user, (bool) $on, Auth::user());
    }

    public function render(): Page
    {
        return view('checklist::livewire.student', $this->listOf($this->user, 'by_teacher'))
            ->title("{$this->user->name}: {$this->activity->title}")
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }
}
