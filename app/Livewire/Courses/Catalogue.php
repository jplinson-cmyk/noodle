<?php

namespace App\Livewire\Courses;

use App\Audit\Audit;
use App\Courses\Categories;
use App\Enums\CourseRole;
use App\Models\Course;
use App\Settings\Settings;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

#[Title('Courses')]
class Catalogue extends Component
{
    use WithPagination;

    #[Url]
    public string $search = '';

    #[Url]
    public string $category = '';

    #[Url]
    public string $status = '';

    public function updated(): void
    {
        $this->resetPage();
    }

    public function restore(int $courseId): void
    {
        $course = Course::onlyTrashed()->findOrFail($courseId);
        $this->authorize('restore', $course);

        $course->restore();
        Audit::log('course.restored', $course, $course, ['title' => $course->title]);

        Flux::toast(variant: 'success', text: __('Course restored.'));
    }

    public function render(): View
    {
        $user = Auth::user();
        $manages = $user->managesSite();

        $courses = Course::query()
            ->when(! $manages, fn (Builder $query) => $query->where(fn (Builder $visible) => $this->visible($visible)))
            ->when($manages, fn (Builder $query) => match ($this->status) {
                'published' => $query->where('is_published', true),
                'draft' => $query->where('is_published', false),
                'deleted' => $query->onlyTrashed(),
                default => $query,
            })
            ->when($this->search !== '', fn (Builder $query) => $query->where(fn (Builder $match) => $match
                ->whereLike('title', "%{$this->search}%")->orWhereLike('code', "%{$this->search}%")))
            ->when($this->category !== '', fn (Builder $query) => $query->whereIn('category_id', Categories::within((int) $this->category)))
            ->with([
                'category',
                'files' => fn ($files) => $files->where('collection', 'cover'),
                'enrolments' => fn ($enrolments) => $enrolments->active()->where('role', CourseRole::Teacher)->with('user'),
            ])
            ->orderBy('title')
            ->orderBy('id')
            ->paginate(12);

        return view('livewire.courses.catalogue', [
            'courses' => $courses,
            'categories' => Categories::options(),
            'manages' => $manages,
        ]);
    }

    /**
     * The query form of CoursePolicy@seeInCatalogue for people without a site role.
     *
     * @param  Builder<Course>  $query
     */
    private function visible(Builder $query): void
    {
        $mine = fn ($enrolments) => $enrolments->where('user_id', Auth::id())->active();

        $query
            ->where(fn (Builder $open) => $open->where('is_published', true)->where('self_enrolment', true))
            ->when(Settings::get('allow_guest_access'), fn (Builder $all) => $all->orWhere(fn (Builder $guests) => $guests->where('is_published', true)
                ->where(fn (Builder $begun) => $begun->whereNull('starts_at')->orWhere('starts_at', '<=', now()))
                ->whereHas('enrolmentMethods', fn (Builder $method) => $method->where('type', 'guest')->where('enabled', true))))
            ->orWhere(fn (Builder $learning) => $learning->where('is_published', true)->whereHas('enrolments', $mine))
            ->orWhereHas('enrolments', fn ($enrolments) => $mine($enrolments)->whereIn('role', [CourseRole::Teacher, CourseRole::Assistant]));
    }
}
