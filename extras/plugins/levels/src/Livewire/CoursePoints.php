<?php

namespace Addons\Levels\Livewire;

use Addons\Levels\Models\CourseRules;
use Addons\Levels\Models\Shown;
use Addons\Levels\Points;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Course;
use App\Models\User;
use App\People\Download;
use Illuminate\Contracts\View\View;
use Illuminate\Pagination\LengthAwarePaginator;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** Points in one course: a student sees the own level, staff see everybody they may see. */
#[Title('Points')]
class CoursePoints extends Component
{
    use WithPagination;

    private const int PER_PAGE = 50;

    /** How many places of the ranking are shown. */
    private const int PLACES = 20;

    #[Locked]
    public Course $course;

    #[Url]
    public string $group = '';

    /** name or points */
    #[Url]
    public string $order = 'name';

    /** Whether the student wants to be in the ranking. */
    public bool $shown = false;

    public function mount(Course $course): void
    {
        $this->course = $course;
        $this->hydrate();
    }

    /** Before every action, not only when the page opens. */
    public function hydrate(): void
    {
        $this->authorize('view', $this->course);
        abort_unless(Gate::allows('levels-view', $this->course), 404);
    }

    public function updated(string $property): void
    {
        if ($property !== 'shown') {
            $this->resetPage();
        }
    }

    public function updatedShown(): void
    {
        // Not somebody of the staff who is only trying out the role of a student.
        abort_unless(Auth::user()->enrolledRole($this->course) === CourseRole::Student, 403);

        $me = ['course_id' => $this->course->id, 'user_id' => Auth::id()];

        if (! $this->shown) {
            Shown::where($me)->delete();
        } elseif (CourseRules::of($this->course)->ranking) { // the teacher may have switched it off meanwhile
            Shown::firstOrCreate($me);
        }
    }

    public function download(string $format): StreamedResponse
    {
        $this->authorize('viewReports', $this->course);
        abort_unless(in_array($format, ['csv', 'xlsx'], true), 422);
        Download::start('levels.points.downloaded', $this->course, $this->course);

        $rules = CourseRules::of($this->course);
        $students = $this->students();
        $people = User::query()->whereIntegerInRaw('id', $students->keys())->get(['id', 'name', 'email'])->keyBy('id');

        return Download::table($format, $this->course->code.' points', [__('Name'), __('Email'), __('Level'), __('Points')],
            $students->map(fn (int $points, int $id) => [$people[$id]->name, $people[$id]->email, $rules->standing($points)['level'], $points])->values());
    }

    public function render(): View
    {
        return Auth::user()->canMark($this->course) ? $this->overview() : $this->own();
    }

    private function overview(): View
    {
        $students = $this->students();
        $page = new LengthAwarePaginator($students->forPage($this->getPage(), self::PER_PAGE), $students->count(), self::PER_PAGE, $this->getPage());

        return view('levels::livewire.overview', [
            'rules' => CourseRules::of($this->course),
            'students' => $page,
            'people' => User::findMany($page->getCollection()->keys())->keyBy('id'),
            'groups' => Groups::courseChoices(Auth::user(), $this->course),
        ])->layoutData(['course' => $this->course, 'wide' => true]);
    }

    private function own(): View
    {
        $user = Auth::user();
        $rules = CourseRules::of($this->course);
        $wanting = $rules->ranking ? Groups::limitCourse(Shown::where('course_id', $this->course->id), $user, $this->course)->pluck('user_id') : collect();
        $points = Points::for($this->course, [$user->id, ...$wanting]);
        $this->shown = $wanting->contains($user->id);

        return view('levels::livewire.own', [
            'rules' => $rules,
            'standing' => $rules->standing($points->get($user->id, 0)),
            'isStudent' => $points->has($user->id),
            'recent' => Points::recent($this->course, $user, $rules),
            'toDo' => Points::toDo($this->course, $user, $rules),
            'hasForum' => $this->course->activities()->where('type', 'forum')->visibleToStudents()->exists(),
            'ranking' => $ranking = $this->ranking($points->only($wanting->all()), $user),
            'people' => User::findMany($ranking->keys())->keyBy('id'),
        ])->layoutData(['course' => $this->course]);
    }

    /**
     * The students this person may see, in the order on screen.
     *
     * @return Collection<int, int> points by user id
     */
    private function students(): Collection
    {
        $points = Points::for($this->course);
        $students = Groups::limitCourse($this->course->enrolments()->getQuery()->active(), Auth::user(), $this->course, ctype_digit($this->group) ? (int) $this->group : null)
            ->where('role', CourseRole::Student)
            ->orderBy(User::select('name')->whereColumn('users.id', 'enrolments.user_id'))->orderBy('enrolments.id')
            ->toBase()->pluck('user_id')->mapWithKeys(fn (int $id) => [$id => $points->get($id, 0)]);

        return $this->order === 'points' ? $students->sortDesc() : $students;
    }

    /**
     * The first places, and the person's own place when it is further down. The same points share a place.
     *
     * @param  Collection<int, int>  $points  of everybody who wants to be in it, by user id
     * @return Collection<int, array{place: int, points: int}> by user id
     */
    private function ranking(Collection $points, User $user): Collection
    {
        $sorted = $points->sortDesc();
        $order = $sorted->values();

        return $sorted->take(self::PLACES)->union($sorted->only([$user->id]))
            ->map(fn (int $own) => ['place' => $order->search($own) + 1, 'points' => $own]);
    }
}
