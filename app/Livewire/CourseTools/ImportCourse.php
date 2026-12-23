<?php

namespace App\Livewire\CourseTools;

use App\Courses\RunImport;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Section;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Livewire\Attributes\Computed;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** Four steps: choose a course, what to include, which sections and activities, and a last look. */
#[Title('Import')]
class ImportCourse extends Component
{
    #[Locked]
    public Course $course;

    #[Locked]
    public int $step = 1;

    public string $search = '';

    public string $sourceId = '';

    public bool $activities = true;

    public bool $names = true;

    public bool $visibility = true;

    public bool $groups = false;

    public bool $gradebook = false;

    /** @var list<int|string> */
    public array $sectionIds = [];

    /** @var list<int|string> */
    public array $activityIds = [];

    /** @var array{sections: int, activities: int, skipped: list<string>}|null */
    #[Locked]
    public ?array $result = null;

    /** Names the import that runs in the background. */
    #[Locked]
    public ?string $ticket = null;

    #[Locked]
    public bool $failed = false;

    public function mount(Course $course): void
    {
        $this->authorize('update', $course);

        $this->course = $course;
    }

    public function next(): void
    {
        $this->authorize('update', $this->course);
        $this->validate(['sourceId' => ['required']], ['sourceId.required' => __('Choose a course to import from.')]);

        if ($this->step === 1) {
            $this->selectAll(true);
        }

        if ($this->step === 3 && $this->sectionIds === []) {
            $this->addError('sectionIds', __('Choose at least one section.'));

            return;
        }

        $this->step = min(4, $this->step + 1);
    }

    public function back(): void
    {
        $this->step = max(1, $this->step - 1);
    }

    /** Every section and activity, or none. */
    public function selectAll(bool $on): void
    {
        $this->sectionIds = $on ? $this->schema->map(fn (Section $section) => (string) $section->id)->all() : [];
        $this->activityIds = $on ? $this->schema->flatMap->activities->map(fn (Activity $activity) => (string) $activity->id)->all() : [];
    }

    public function import(): void
    {
        $this->authorize('update', $this->course);
        abort_unless($this->step === 4 && $this->result === null && $this->ticket === null, 409);

        $this->failed = false;
        $this->ticket = Str::random(40);
        RunImport::dispatch(
            $this->ticket,
            Auth::user(),
            $this->source,
            $this->course,
            array_map(intval(...), $this->sectionIds),
            $this->activities ? array_map(intval(...), $this->activityIds) : [],
            ['names' => $this->names, 'visibility' => $this->visibility, 'groups' => $this->groups, 'gradebook' => $this->gradebook],
        );
        $this->arrive();
    }

    /** The page asks this until the import is done. */
    public function arrive(): void
    {
        $outcome = $this->ticket ? RunImport::outcome($this->ticket) : null;

        if ($outcome !== null) {
            $this->ticket = null;
            $this->failed = $outcome === 'failed';
            $this->result = $this->failed ? null : $outcome;
        }
    }

    /** Looked up among the courses this person may import from, so any other id is a 404. */
    #[Computed]
    public function source(): Course
    {
        $course = $this->courses()->findOrFail((int) $this->sourceId);
        $this->authorize('update', $course);

        return $course;
    }

    /** @return Collection<int, Section> */
    #[Computed]
    public function schema(): Collection
    {
        return $this->source->sections()->with('activities')->get();
    }

    public function render(): View
    {
        $this->authorize('update', $this->course);

        $term = '%'.trim($this->search).'%';

        return view('livewire.course-tools.import-course', [
            'choices' => $this->step > 1 ? collect() : $this->courses()
                ->when(trim($this->search) !== '', fn (Builder $query) => $query->where(fn (Builder $q) => $q->whereLike('title', $term)->orWhereLike('code', $term)))
                ->orderBy('title')->limit(50)->get(),
        ])->layoutData(['course' => $this->course]);
    }

    /** @return Builder<Course> the courses this person teaches, or all for those who manage the site */
    private function courses(): Builder
    {
        return Course::query()->whereKeyNot($this->course->id)
            ->unless(Auth::user()->managesSite(), fn (Builder $query) => $query->whereHas('enrolments', fn (Builder $enrolment) => $enrolment->active()
                ->where('user_id', Auth::id())->where('role', CourseRole::Teacher)));
    }
}
