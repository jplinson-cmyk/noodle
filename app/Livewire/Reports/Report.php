<?php

namespace App\Livewire\Reports;

use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** What every report of a course shares: who may open it, the group menu and the frame around it. */
abstract class Report extends Component
{
    use WithPagination;

    protected const ABILITY = 'viewReports';

    protected const TITLE = '';

    protected const PER_PAGE = 100;

    #[Locked]
    public Course $course;

    #[Url]
    public string $group = '';

    public function mount(Course $course): void
    {
        $this->course = $course;
        $this->authorize(static::ABILITY, $course);
    }

    /** Before every action, not only when the page opens. */
    public function hydrate(): void
    {
        abort_if($this->course->trashed(), 404);
        $this->authorize(static::ABILITY, $this->course);
    }

    public function updated(string $property): void
    {
        $this->resetPage();
    }

    protected function groupId(): ?int
    {
        return ctype_digit($this->group) ? (int) $this->group : null;
    }

    /**
     * Enrolments of people with access now whom this viewer may see, by name.
     *
     * @return Builder<Enrolment>
     */
    protected function people(?CourseRole $role): Builder
    {
        return Groups::limitCourse($this->course->enrolments()->getQuery()->active(), Auth::user(), $this->course, $this->groupId())
            ->when($role, fn (Builder $query) => $query->where('role', $role))
            ->with('user')
            ->orderBy(User::select('name')->whereColumn('users.id', 'enrolments.user_id'))->orderBy('enrolments.id');
    }

    /** @param  array<string, mixed>  $data */
    protected function page(string $view, array $data): View
    {
        return view($view, ['groups' => Groups::courseChoices(Auth::user(), $this->course), 'title' => __(static::TITLE), ...$data])
            ->title(__(static::TITLE))->layoutData(['course' => $this->course, 'wide' => true]);
    }
}
