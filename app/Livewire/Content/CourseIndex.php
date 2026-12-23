<?php

namespace App\Livewire\Content;

use App\Activities\ActivityTypes;
use App\Content\Contents;
use App\Livewire\Content\Concerns\EditsOutline;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Support\EditMode;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\On;
use Livewire\Component;

/** The list of sections and activities in the left drawer of every page of a course. */
class CourseIndex extends Component
{
    use EditsOutline;

    #[Locked]
    public Course $course;

    /** The activity on screen, if the page shows one. */
    #[Locked]
    public ?Activity $activity = null;

    /** The section the page shows alone, if it does. */
    #[Locked]
    public ?int $sectionId = null;

    /** On the course page itself, which has the dialogs for adding, moving and section settings. */
    #[Locked]
    public bool $onPage = false;

    /** The row whose menu was asked for, such as "activity-12". */
    public string $menuFor = '';

    public function mount(): void
    {
        $this->sectionId = request()->integer('section') ?: null;
        $this->onPage = request()->routeIs('courses.show');
    }

    public function hydrate(): void
    {
        abort_if($this->course->trashed(), 404);
        Gate::authorize('view', $this->course);
    }

    #[On('outline-changed')]
    public function reload(): void {}

    /** These two dialogs are on the course page, which asks the policy itself. */
    public function openMove(string $kind, int $id): void
    {
        $this->dispatch('open-move', kind: $kind, id: $id)->to(CoursePage::class);
    }

    public function editSection(int $id): void
    {
        $this->dispatch('edit-section', id: $id)->to(CoursePage::class);
    }

    public function render(): View
    {
        $user = Auth::user();

        // Other pages of a course, such as joining it, may be open to people who cannot see inside.
        $allowed = $user !== null && $user->can('view', $this->course);
        $learner = $allowed && $user->learnsIn($this->course);

        return view('livewire.content.course-index', [
            'sections' => $allowed ? Contents::for($this->course, $user) : collect(),
            'types' => ActivityTypes::all(),
            'user' => $user,
            'learner' => $learner,
            'staff' => $allowed && $user->canMark($this->course),
            'editing' => $allowed && EditMode::on($user) && $user->can('update', $this->course),
            'collapsed' => $allowed ? $this->collapsed() : [],
            'kept' => $this->keptId ? $this->course->activities()->find($this->keptId) : null,
            'completed' => $learner ? ActivityCompletion::where('user_id', $user->id)
                ->whereIn('activity_id', $this->course->activities()->select('id'))->pluck('activity_id')->all() : [],
        ]);
    }

    protected function outlineChanged(): void
    {
        $this->dispatch('outline-changed')->to(CoursePage::class);

        // The page of an activity that was just deleted cannot stay open.
        if ($this->activity && ! Activity::whereKey($this->activity->id)->exists()) {
            $this->redirectRoute('courses.show', $this->course, navigate: true);
        }
    }
}
