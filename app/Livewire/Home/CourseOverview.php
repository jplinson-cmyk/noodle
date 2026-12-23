<?php

namespace App\Livewire\Home;

use App\Enums\CompletionRule;
use App\Enums\CourseRole;
use App\Models\Activity;
use App\Models\Course;
use App\Models\CourseUserFlag;
use App\Models\Enrolment;
use App\Models\User;
use App\Support\Preferences;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** The person's courses, as a dashboard block and as the My courses page. Every course is found through their own enrolments. */
class CourseOverview extends Component
{
    use WithPagination;

    private const CHOICES = [
        'filter' => ['all', 'inprogress', 'future', 'past', 'starred', 'hidden'],
        'sort' => ['title', 'accessed'],
        'layout' => ['card', 'list', 'summary'],
        'size' => ['12', '24', 'all'],
    ];

    #[Locked]
    public string $filter = 'all';

    #[Locked]
    public string $sort = 'accessed';

    #[Locked]
    public string $layout = 'card';

    #[Locked]
    public string $size = '12';

    public string $search = '';

    public function mount(): void
    {
        foreach (array_keys(self::CHOICES) as $what) {
            $this->{$what} = Preferences::get(Auth::user(), "courses.{$what}", $this->{$what});
        }
    }

    public function choose(string $what, string $value): void
    {
        abort_unless(in_array($value, self::CHOICES[$what] ?? [], true), 422);

        $this->{$what} = $value;
        $this->resetPage('coursesPage');
        Preferences::set(Auth::user(), "courses.{$what}", $value);
    }

    public function updatedSearch(): void
    {
        $this->resetPage('coursesPage');
    }

    public function star(int $courseId): void
    {
        $this->flip($courseId, 'starred');
    }

    public function removeFromView(int $courseId): void
    {
        $this->flip($courseId, 'hidden');
    }

    public function render(): View
    {
        $user = Auth::user()->load(['enrolments.course.category', 'enrolments.course.files' => fn ($files) => $files->where('collection', 'cover')]);
        $flags = CourseUserFlag::where('user_id', $user->id)->get()->keyBy('course_id');
        $courses = $this->courses($user);
        $listed = $this->sorted($courses->filter(fn (Course $course) => $this->matches($course, $flags->get($course->id))), $flags);
        $perPage = $this->size === 'all' ? max(1, $listed->count()) : (int) $this->size;
        $page = min(max(1, $this->getPage('coursesPage')), max(1, (int) ceil($listed->count() / $perPage)));

        $onPage = new LengthAwarePaginator($listed->forPage($page, $perPage)->values(), $listed->count(), $perPage, $page, ['pageName' => 'coursesPage']);

        return view('livewire.home.course-overview', [
            'courses' => $onPage,
            'none' => $courses->isEmpty(),
            'flags' => $flags,
            'progress' => $this->progress($onPage->getCollection(), $user),
            'roles' => $user->enrolments->filter->isCurrent()->pluck('role', 'course_id'),
            'filters' => [
                'all' => __('All (except removed from view)'), 'inprogress' => __('In progress'), 'future' => __('Future'),
                'past' => __('Past'), 'starred' => __('Starred'), 'hidden' => __('Removed from view'),
            ],
            'sorts' => ['title' => __('Sort by course name'), 'accessed' => __('Sort by last accessed')],
            'layouts' => ['card' => [__('Card'), 'squares-2x2'], 'list' => [__('List'), 'list-bullet'], 'summary' => [__('Summary'), 'bars-3-bottom-left']],
        ]);
    }

    private function flip(int $courseId, string $flag): void
    {
        $course = $this->courses(Auth::user()->load('enrolments.course'))->firstWhere('id', $courseId) ?? abort(404);
        $row = CourseUserFlag::firstOrNew(['user_id' => Auth::id(), 'course_id' => $course->id]);
        $row->fill([$flag => ! $row->{$flag}])->save();
    }

    /**
     * Students do not hear about a course until it is published. A deleted course has no model.
     *
     * @return Collection<int, Course>
     */
    private function courses(User $user): Collection
    {
        return $user->enrolments->toBase()
            ->filter(fn (Enrolment $enrolment) => $enrolment->isCurrent() && $enrolment->course !== null
                && ($enrolment->role !== CourseRole::Student || $enrolment->course->is_published))
            ->map(fn (Enrolment $enrolment) => $enrolment->course)
            ->values();
    }

    private function matches(Course $course, ?CourseUserFlag $flags): bool
    {
        $hidden = (bool) $flags?->hidden;

        return ($this->filter === 'hidden' ? $hidden : ! $hidden)
            && match ($this->filter) {
                'inprogress' => $course->hasStarted() && ! $course->hasEnded(),
                'future' => ! $course->hasStarted(),
                'past' => $course->hasEnded(),
                'starred' => (bool) $flags?->starred,
                default => true,
            }
        && (blank($this->search) || Str::contains($course->title.' '.$course->code, trim($this->search), ignoreCase: true));
    }

    /** @return Collection<int, Course> */
    private function sorted(Collection $courses, Collection $flags): Collection
    {
        $title = fn (Course $course) => Str::lower($course->title);

        return $this->sort === 'title'
            ? $courses->sortBy($title)
            : $courses->sortBy([
                fn (Course $a, Course $b) => ($flags->get($b->id)?->last_accessed_at?->timestamp ?? 0) <=> ($flags->get($a->id)?->last_accessed_at?->timestamp ?? 0),
                fn (Course $a, Course $b) => $title($a) <=> $title($b),
            ]);
    }

    /**
     * The same sum as Completion::progress(), for all courses in one query.
     *
     * @param  Collection<int, Course>  $courses
     * @return Collection<int, float> percent by course id; courses with nothing to track are missing
     */
    private function progress(Collection $courses, User $user): Collection
    {
        return Activity::query()
            ->visibleToStudents()
            ->learntBy($user)
            ->whereIn('course_id', $courses->filter->tracksCompletion()->pluck('id'))
            ->where('completion_rule', '!=', CompletionRule::None)
            ->withExists(['completions as is_done' => fn (Builder $own) => $own->whereBelongsTo($user)])
            ->get()
            ->groupBy('course_id')
            ->map(fn (Collection $tracked) => 100 * $tracked->where('is_done', true)->count() / $tracked->count());
    }
}
