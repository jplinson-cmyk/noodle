<?php

namespace App\Livewire\CourseTools;

use App\Courses\ResetCourse as Reset;
use App\Enums\CourseRole;
use App\Models\Course;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('Reset course')]
class ResetCourse extends Component
{
    #[Locked]
    public Course $course;

    public ?string $starts_at = null;

    public ?string $ends_at = null;

    public bool $events = false;

    public bool $completion = false;

    public bool $grades = false;

    public bool $grade_items = false;

    /** @var list<string> */
    public array $types = [];

    /** @var list<string> */
    public array $roles = [];

    /** The course short name, typed by hand. */
    public string $confirmation = '';

    /** @var list<array{label: string, done: bool}>|null */
    #[Locked]
    public ?array $result = null;

    public function mount(Course $course): void
    {
        $this->authorize('update', $course);

        $this->course = $course;
    }

    public function review(): void
    {
        $this->authorize('update', $this->course);
        $this->chosen();

        $this->reset('confirmation', 'result');
        Flux::modal('reset-course')->show();
    }

    public function run(): void
    {
        $this->authorize('update', $this->course);

        $what = $this->chosen();
        $this->validate(['confirmation' => ['required', Rule::in([$this->course->code])]], [
            'confirmation' => __('Type the course short name exactly as shown.'),
        ]);

        $this->result = Reset::run($this->course, $what);
        $this->reset('starts_at', 'ends_at', 'events', 'completion', 'grades', 'grade_items', 'types', 'roles', 'confirmation');
        Flux::modal('reset-course')->close();
    }

    public function render(): View
    {
        $this->authorize('update', $this->course);

        return view('livewire.course-tools.reset-course', [
            'kinds' => Reset::types($this->course),
            'students' => $this->course->enrolments()->active()->where('role', CourseRole::Student)->count(),
        ])->layoutData(['course' => $this->course]);
    }

    /** @return array<string, mixed> only what was chosen */
    private function chosen(): array
    {
        $valid = $this->validate([
            'starts_at' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'ends_at' => ['nullable', 'date_format:Y-m-d\TH:i'],
            'events' => ['boolean'],
            'completion' => ['boolean'],
            'grades' => ['boolean'],
            'grade_items' => ['boolean'],
            'types' => ['array'],
            'types.*' => [Rule::in(Reset::types($this->course)->keys()->all())],
            'roles' => ['array'],
            'roles.*' => [Rule::in([CourseRole::Student->value, CourseRole::Assistant->value])],
        ], attributes: ['starts_at' => __('start date'), 'ends_at' => __('end date')]);

        $chosen = array_filter([
            ...$valid,
            'starts_at' => LocalTime::toUtc($valid['starts_at'] ?: null),
            'ends_at' => LocalTime::toUtc($valid['ends_at'] ?: null),
        ]);

        if ($chosen === []) {
            throw ValidationException::withMessages(['nothing' => __('Choose something to reset.')]);
        }

        $start = $chosen['starts_at'] ?? $this->course->starts_at;
        $end = $chosen['ends_at'] ?? $this->course->ends_at;

        if ((isset($chosen['starts_at']) || isset($chosen['ends_at'])) && $start && $end && ! $end->gt($start)) {
            throw ValidationException::withMessages(['ends_at' => __('The course must end after it starts, and it would end on :date.', ['date' => LocalTime::display($end)])]);
        }

        return $chosen;
    }
}
