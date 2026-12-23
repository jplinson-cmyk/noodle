<?php

namespace App\Livewire\Groups;

use App\Enums\CourseRole;
use App\Groups\AutoCreate;
use App\Models\Course;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('Auto-create groups')]
class AutoCreateGroups extends Component
{
    private const MAX_GROUPS = 500;

    #[Locked]
    public Course $course;

    public string $scheme = '';

    public string $by = 'groups';

    public ?int $count = null;

    public string $role = 'student';

    public string $order = 'random';

    public bool $preventSmall = false;

    public bool $skipGrouped = false;

    /** Empty for none, new, or a grouping id. */
    public string $grouping = '';

    public string $groupingName = '';

    /** Fixed when the page opens, so what the preview shows is what Submit makes. */
    #[Locked]
    public int $seed = 0;

    #[Locked]
    public bool $previewing = false;

    public function mount(Course $course): void
    {
        $this->authorize('manageGroups', $course);

        $this->course = $course;
        $this->scheme = __('Group @');
        $this->seed = random_int(1, PHP_INT_MAX >> 1);
    }

    /** What is on screen no longer matches the preview. */
    public function updated(): void
    {
        $this->previewing = false;
    }

    public function preview(): void
    {
        $this->plan();
        $this->previewing = true;
    }

    public function create(): void
    {
        $plan = $this->plan();

        DB::transaction(function () use ($plan) {
            AutoCreate::create($this->course, $plan, match ($this->grouping) {
                '' => null,
                'new' => $this->course->groupings()->create(['name' => trim($this->groupingName)]),
                default => $this->course->groupings()->findOrFail((int) $this->grouping),
            });
        });

        session()->flash('status', trans_choice('{1}1 group created.|[2,*]:count groups created.', count($plan)));
        $this->redirectRoute('courses.groups', $this->course, navigate: true);
    }

    public function render(): View
    {
        $this->authorize('manageGroups', $this->course);

        return view('livewire.groups.auto-create-groups', [
            'groupings' => $this->course->groupings()->get(),
            'roles' => CourseRole::cases(),
            'plan' => $this->previewing ? $this->plan() : null,
        ])->layoutData(['course' => $this->course, 'wide' => true]);
    }

    /** @return list<array{name: string, people: list<array{id: int, name: string}>}> */
    private function plan(): array
    {
        $this->authorize('manageGroups', $this->course);

        $this->validate([
            'scheme' => ['required', 'string', 'max:140', 'regex:/[@#]/'],
            'by' => ['required', Rule::in(['groups', 'members'])],
            'count' => ['required', 'integer', 'min:1', 'max:'.self::MAX_GROUPS],
            'role' => ['nullable', Rule::enum(CourseRole::class)],
            'order' => ['required', Rule::in(['random', 'first_name', 'last_name'])],
            'grouping' => ['nullable', Rule::when(! in_array($this->grouping, ['', 'new'], true), ['integer', Rule::exists('groupings', 'id')->where('course_id', $this->course->id)])],
            'groupingName' => [Rule::requiredIf($this->grouping === 'new'), 'nullable', 'string', 'max:150',
                Rule::when($this->grouping === 'new', Rule::unique('groupings', 'name')->where('course_id', $this->course->id))],
        ], ['scheme.regex' => __('Put @ or # in the name, so every group gets its own.')], [
            'scheme' => __('naming scheme'), 'count' => __('number'), 'groupingName' => __('grouping name'),
        ]);

        $plan = AutoCreate::plan($this->course, [
            'scheme' => trim($this->scheme), 'by' => $this->by, 'count' => $this->count, 'role' => $this->role,
            'order' => $this->order, 'prevent_small' => $this->preventSmall, 'skip_grouped' => $this->skipGrouped,
        ], $this->seed);

        if ($plan === [] || array_sum(array_map(fn (array $group) => count($group['people']), $plan)) === 0) {
            throw ValidationException::withMessages(['role' => __('There is nobody to put in groups.')]);
        }

        if (count($plan) > self::MAX_GROUPS) {
            throw ValidationException::withMessages(['count' => __('That makes more than :max groups.', ['max' => self::MAX_GROUPS])]);
        }

        if (max(array_map(fn (array $group) => Str::length($group['name']), $plan)) > 150) {
            throw ValidationException::withMessages(['scheme' => __('This makes names of more than 150 characters. Use a shorter naming scheme.')]);
        }

        if ($used = $this->course->groups()->whereIn('name', array_column($plan, 'name'))->pluck('name')->sort(SORT_NATURAL)->first()) {
            throw ValidationException::withMessages(['scheme' => __('A group named ":name" exists already. Change the naming scheme.', ['name' => $used])]);
        }

        return $plan;
    }
}
