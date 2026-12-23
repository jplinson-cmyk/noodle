<?php

namespace App\Livewire\Home\Blocks;

use App\Activities\ActivityTypes;
use App\Availability\Availability as Restrictions;
use App\Enums\AttemptStatus;
use App\Enums\CourseRole;
use App\Enums\SubmissionStatus;
use App\Groups\Groups;
use App\Livewire\Calendar\Deadlines;
use App\Livewire\Calendar\Entries;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use App\Support\LocalTime;
use App\Support\Preferences;
use Carbon\CarbonInterface;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** What the person has to do next: work due as a student, and work waiting for a mark as a teacher. */
class Timeline extends Component
{
    private const PAGE = 20;

    private const PER_COURSE = 5;

    /** Days ahead of each choice; the two without a number are handled in window(). */
    public const FILTERS = ['all' => null, 'overdue' => null, 'week' => 7, 'month' => 30, 'quarter' => 91, 'half' => 182];

    #[Locked]
    public string $filter = 'all';

    #[Locked]
    public string $sort = 'dates';

    public string $search = '';

    #[Locked]
    public int $limit = self::PAGE;

    /** @var list<int> courses showing all their rows */
    #[Locked]
    public array $opened = [];

    public function mount(): void
    {
        $this->filter = Preferences::get(Auth::user(), 'timeline.filter', 'all');
        $this->sort = Preferences::get(Auth::user(), 'timeline.sort', 'dates');
    }

    public function updatedSearch(): void
    {
        $this->reset('limit', 'opened');
    }

    public function choose(string $what, string $value): void
    {
        abort_unless(match ($what) {
            'filter' => array_key_exists($value, self::FILTERS),
            'sort' => in_array($value, ['dates', 'courses'], true),
            default => false,
        }, 422);

        $this->{$what} = $value;
        $this->reset('limit', 'opened');
        Preferences::set(Auth::user(), "timeline.{$what}", $value);
    }

    public function showMore(): void
    {
        $this->limit += self::PAGE;
    }

    public function openCourse(int $id): void
    {
        $this->opened[] = $id;
    }

    public function render(): View
    {
        $user = Auth::user()->load('enrolments.course');

        // Students do not hear about a course until it is published. A deleted course has no model.
        $enrolments = $user->enrolments->filter(fn (Enrolment $enrolment) => $enrolment->isCurrent() && $enrolment->course !== null
            && ($enrolment->role !== CourseRole::Student || $enrolment->course->is_published));

        $rows = $this->learning($user)
            ->concat($this->marking($enrolments->where('role', '!=', CourseRole::Student)->pluck('course'), $user))
            ->filter(fn (array $row) => blank($this->search) || Str::contains(
                implode(' ', [$row['activity']->title, $row['activity']->course->title, ActivityTypes::get($row['activity']->type)->label()]),
                trim($this->search),
                ignoreCase: true,
            ))
            ->sortBy(fn (array $row) => $row['at']?->timestamp ?? PHP_INT_MAX) // no date goes last
            ->values();

        return view('livewire.home.blocks.timeline', [
            'user' => $user,
            'noCourses' => $enrolments->isEmpty(),
            'filters' => [
                'all' => __('All'), 'overdue' => __('Overdue'), 'week' => __('Next 7 days'), 'month' => __('Next 30 days'),
                'quarter' => __('Next 3 months'), 'half' => __('Next 6 months'),
            ],
            'sorts' => ['dates' => __('Sort by dates'), 'courses' => __('Sort by courses')],
            'more' => $this->sort === 'dates' && $rows->count() > $this->limit,
            'days' => $this->sort === 'dates'
                ? $rows->take($this->limit)->groupBy(fn (array $row) => $row['local']?->toDateString() ?? '')
                : collect(),
            'courses' => $this->sort === 'courses' ? $this->byCourse($enrolments->pluck('course'), $rows) : collect(),
        ]);
    }

    /** @return Collection<int, array{course: Course, rows: Collection<int, array<string, mixed>>, more: bool}> */
    private function byCourse(Collection $courses, Collection $rows): Collection
    {
        $grouped = $rows->groupBy(fn (array $row) => $row['activity']->course_id);

        return $courses->sortBy('title')->map(function (Course $course) use ($grouped) {
            $own = $grouped->get($course->id, collect());
            $open = in_array($course->id, $this->opened, true);

            return ['course' => $course, 'rows' => $open ? $own : $own->take(self::PER_COURSE), 'more' => ! $open && $own->count() > self::PER_COURSE];
        });
    }

    /** @return array{CarbonInterface, CarbonInterface} work more than two weeks late drops off the list and stays in the calendar */
    private function window(User $user): array
    {
        return match ($this->filter) {
            'overdue' => [now()->subWeeks(2), now()],
            'week', 'month', 'quarter', 'half' => [
                LocalTime::toUtc(Entries::local(now(), $user)->toDateString(), $user),
                now()->addDays(self::FILTERS[$this->filter]),
            ],
            default => [now()->subWeeks(2), now()->addYears(5)],
        };
    }

    /** @return Collection<int, array<string, mixed>> unfinished work this person can do now */
    private function learning(User $user): Collection
    {
        $closed = Restrictions::closedIds($user);

        return Deadlines::between($user, ...$this->window($user))
            ->filter(fn (array $entry) => $entry['learner'] && ! $entry['done']
                && ! in_array($entry['activity']->id, $closed, true) && $this->canStart($entry))
            ->when($this->filter === 'overdue', fn (Collection $all) => $all->where('overdue', true))
            ->map(fn (array $entry) => [
                'activity' => $entry['activity'],
                'at' => $entry['due_at'],
                'local' => $entry['local'],
                'overdue' => $entry['overdue'],
                'note' => __(':type is due', ['type' => ActivityTypes::get($entry['activity']->type)->label()]),
                'url' => route('activities.show', $entry['activity']),
                'action' => match ($entry['activity']->type) {
                    'assignment' => __('Add submission'),
                    'quiz' => __('Attempt quiz'),
                    'feedback' => __('Answer the questions'),
                    'choice' => __('Make a choice'),
                    'lesson' => __('Start lesson'),
                    default => null,
                },
            ])
            ->toBase();
    }

    /** Past due without being overdue means there is nothing to hand in, so it stays off the list. */
    private function canStart(array $entry): bool
    {
        $activity = $entry['activity'];

        if ($activity->opens_at?->isFuture() || $activity->course->hasEnded()) {
            return false;
        }

        // Due later but already closed means a personal extension.
        return $entry['due_at']->isFuture() || ($entry['overdue'] && ! $activity->closes_at?->isPast());
    }

    /**
     * Work waiting for a person to mark. Leaves out students who are no longer enrolled.
     *
     * @param  Collection<int, Course>  $courses
     * @return Collection<int, array<string, mixed>>
     */
    private function marking(Collection $courses, User $user): Collection
    {
        if ($courses->isEmpty() || $this->filter === 'overdue') {
            return collect();
        }

        $enrolled = fn (Builder $person) => $person->whereHas('enrolments', fn (Builder $enrolment) => $enrolment->active()
            ->where('role', CourseRole::Student)
            ->whereColumn('enrolments.course_id', 'activities.course_id'));
        $submissions = fn (Builder $work) => $work->current()->where('status', SubmissionStatus::Submitted)
            ->where(fn (Builder $by) => $by->whereNotNull('group_id')->orWhereHas('user', $enrolled));
        $attempts = fn (Builder $work) => $work->where('status', AttemptStatus::Submitted)->whereHas('user', $enrolled);

        return Activity::query()
            ->whereIn('course_id', $courses->pluck('id'))
            ->when($this->filter !== 'all', fn (Builder $query) => $query->whereBetween('due_at', $this->window($user)))
            ->where(fn (Builder $either) => $either->whereHas('submissions', $submissions)->orWhereHas('attempts', $attempts))
            ->withCount(['submissions as waiting_submissions' => $submissions, 'attempts as waiting_attempts' => $attempts])
            ->with('course')
            ->get()
            ->toBase()
            ->each(function (Activity $activity) use ($user, $submissions, $attempts): void {
                // With separate groups an assistant marks only the work of their own.
                if (($groups = Groups::visibleTo($user, $activity)) !== null) {
                    $activity->loadCount([
                        'submissions as waiting_submissions' => fn (Builder $work) => $submissions($work)->where(fn (Builder $by) => $by
                            ->whereIn('group_id', $groups->modelKeys())
                            ->orWhere(fn (Builder $alone) => Groups::limit($alone->whereNull('group_id'), $user, $activity))),
                        'attempts as waiting_attempts' => fn (Builder $work) => Groups::limit($attempts($work), $user, $activity),
                    ]);
                }
            })
            ->filter(fn (Activity $activity) => $activity->waiting_submissions + $activity->waiting_attempts > 0)
            ->map(fn (Activity $activity) => [
                'activity' => $activity,
                'at' => $activity->due_at,
                'local' => $activity->due_at ? Entries::local($activity->due_at, $user) : null,
                'overdue' => false,
                'note' => trans_choice(':count to mark|:count to mark', $activity->waiting_submissions + $activity->waiting_attempts),
                'url' => $activity->waiting_submissions ? route('assignments.submissions', $activity) : route('quizzes.attempts', $activity),
                'action' => __('Grade'),
            ]);
    }
}
