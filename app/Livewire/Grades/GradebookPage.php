<?php

namespace App\Livewire\Grades;

use App\Grades\GradeBook;
use App\Groups\Groups;
use App\Models\Course;
use App\Models\Grade;
use App\Models\GradeItem;
use App\Models\Group;
use App\Models\User;
use Carbon\CarbonInterface;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Arr;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** What every staff page of the gradebook shares. */
abstract class GradebookPage extends Component
{
    #[Locked]
    public Course $course;

    /** A group id, or empty for everyone this person may see. */
    public string $group = '';

    public function mount(Course $course): void
    {
        $this->course = $course;
        $this->allow();
    }

    /** Runs on every later request too, so staff who leave the course lose the page at once. */
    public function hydrate(): void
    {
        $this->allow();
    }

    protected function allow(): void
    {
        $this->authorize('viewGradebook', $this->course);
    }

    /** @param  array<string, mixed>  $data */
    protected function page(string $view, string $title, array $data = []): View
    {
        return view($view, $data + ['heading' => $title, 'groups' => $this->groups()])
            ->title($title.': '.$this->course->title)
            ->layoutData(['course' => $this->course, 'wide' => true, 'canEdit' => Auth::user()->canMark($this->course)]);
    }

    /** @return Collection<int, Group> empty when the course does not work in groups */
    protected function groups(): Collection
    {
        return match (true) {
            $this->course->group_mode === 'separate' && ! Auth::user()->canTeach($this->course) => Groups::of(Auth::user(), $this->course),
            in_array($this->course->group_mode, ['separate', 'visible'], true) => $this->course->groups()->orderBy('name')->get(),
            default => collect(),
        };
    }

    /** @return Builder<User> */
    protected function students(): Builder
    {
        return GradeBook::studentsFor($this->course, Auth::user(), ctype_digit($this->group) ? (int) $this->group : null);
    }

    protected function item(int $id): GradeItem
    {
        return GradeBook::items([$this->course->id])->findOrFail($id);
    }

    /** One student whose grade for this item the signed-in person may see. */
    protected function reachable(GradeItem $item, int $studentId): User
    {
        $student = GradeBook::studentsFor($this->course, Auth::user())->findOrFail($studentId);
        abort_unless($item->activity === null || Groups::reaches(Auth::user(), $student, $item->activity), 404);

        return $student;
    }

    /**
     * One grade with its options, in one step: unlocking and hiding come first, and locking last.
     *
     * @param  array{excluded: bool, is_hidden: bool, hidden_until?: ?CarbonInterface, locked: bool}  $flags
     */
    protected function store(GradeItem $item, User $student, ?Grade $grade, string $points, string $feedback, array $flags): void
    {
        GradeBook::flag($item, $student, Arr::except($flags, $flags['locked'] ? 'locked' : []));
        $number = $item->takesPoints() ? $this->number($points) : null;

        if ($number !== $this->number($grade?->points) || trim($feedback) !== (string) $grade?->feedback) {
            GradeBook::record($item, $student, $number, $feedback, Auth::user(), 'gradebook');
        }

        if ($flags['locked']) {
            GradeBook::flag($item, $student, ['locked' => true]);
        }
    }

    protected function number(?string $value): ?float
    {
        return trim((string) $value) === '' ? null : (float) $value;
    }

    /** @return list<string> */
    protected function pointsRules(GradeItem $item): array
    {
        return $item->type === 'scale'
            ? ['nullable', 'integer', 'min:1', 'max:'.(int) $item->max_points]
            : ['nullable', 'numeric', 'decimal:0,2', 'min:'.(float) $item->min_points, 'max:'.(float) $item->max_points];
    }

    protected function pointsMessage(GradeItem $item): string
    {
        return $item->type === 'scale'
            ? __('Choose a word from the scale.')
            : __('Enter a mark from :min to :max, with up to 2 decimals.', ['min' => (float) $item->min_points, 'max' => (float) $item->max_points]);
    }
}
