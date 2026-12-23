<?php

namespace App\Livewire\Admin\Courses;

use App\Backups\Backups;
use App\Models\Backup;
use App\Models\Course;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Course > More > Backup: make a backup, and the ones already made. */
#[Title('Backup')]
class CourseBackups extends Component
{
    #[Locked]
    public Course $course;

    public bool $people = false;

    public bool $grades = true;

    public bool $files = true;

    public function mount(Course $course): void
    {
        $this->course = $course;
        Gate::authorize('update', $course);
    }

    public function hydrate(): void
    {
        abort_if($this->course->trashed(), 404);
        Gate::authorize('update', $this->course);
    }

    public function start(): void
    {
        abort_if($this->people && ! Auth::user()->managesSite(), 403);

        if (Backup::where('course_id', $this->course->id)->whereIn('status', Backup::UNFINISHED)->where('created_at', '>', now()->subHour())->exists()) {
            $this->addError('start', __('A backup of this course is already being made. Wait for it to finish.'));

            return;
        }

        Backups::start($this->course, Auth::user(), $this->people, $this->files, $this->grades);
        Flux::toast(variant: 'success', text: __('Backup started. It appears in the list when it is ready.'));
    }

    public function delete(int $id): void
    {
        $backup = Backup::where('course_id', $this->course->id)->findOrFail($id);
        Gate::authorize('delete', $backup);

        Backups::delete($backup);
        Flux::toast(variant: 'success', text: __('Backup deleted.'));
    }

    public function render(): View
    {
        return view('livewire.admin.courses.course-backups', [
            'mayTakePeople' => Auth::user()->managesSite(),
            'backups' => Backup::where('course_id', $this->course->id)->with(['course', 'creator:id,name'])->latest('id')->limit(50)->get()
                ->filter(fn (Backup $backup) => Gate::allows('view', $backup)),
        ])->layoutData(['course' => $this->course]);
    }
}
