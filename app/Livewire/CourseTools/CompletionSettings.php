<?php

namespace App\Livewire\CourseTools;

use App\Audit\Audit;
use App\Courses\CheckCompletion;
use App\Courses\CourseCompletion;
use App\Enums\CompletionRule;
use App\Models\Activity;
use App\Models\Course;
use App\Support\LocalTime;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Date;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** What a student has to do to finish the course. */
#[Title('Course completion')]
class CompletionSettings extends Component
{
    #[Locked]
    public Course $course;

    public string $match = 'all';

    /** @var list<int|string> */
    public array $activityIds = [];

    public string $activityMatch = 'all';

    public bool $dateOn = false;

    public ?string $date = null;

    public bool $gradeOn = false;

    public string|int|float|null $grade = '';

    public bool $self = false;

    public function mount(Course $course): void
    {
        $this->authorize('update', $course);

        $this->course = $course;
        $criteria = $course->completion_criteria ?? [];

        $this->fill([
            'match' => $criteria['match'] ?? 'all',
            'activityIds' => array_map(strval(...), array_values(array_intersect($criteria['activities']['ids'] ?? [], $this->tracked()->modelKeys()))),
            'activityMatch' => $criteria['activities']['match'] ?? 'all',
            'dateOn' => isset($criteria['date']),
            'date' => isset($criteria['date']) ? LocalTime::forInput(Date::parse($criteria['date'])) : null,
            'gradeOn' => isset($criteria['grade']),
            'grade' => $criteria['grade'] ?? '',
            'self' => $criteria['self'] ?? false,
        ]);
    }

    public function save(): void
    {
        $this->authorize('update', $this->course);

        $valid = $this->validate([
            'match' => ['required', Rule::in(['all', 'any'])],
            'activityMatch' => ['required', Rule::in(['all', 'any'])],
            'activityIds' => ['array'],
            'activityIds.*' => ['integer', Rule::in($this->tracked()->modelKeys())],
            'dateOn' => ['boolean'],
            'date' => ['exclude_unless:dateOn,true', 'required', 'date_format:Y-m-d\TH:i'],
            'gradeOn' => ['boolean'],
            'grade' => ['exclude_unless:gradeOn,true', 'required', 'numeric', 'between:0,100'],
            'self' => ['boolean'],
        ], attributes: ['date' => __('date'), 'grade' => __('grade'), 'activityIds.*' => __('activity')]);

        $criteria = array_filter([
            'activities' => $valid['activityIds'] === [] ? null : [
                'match' => $valid['activityMatch'],
                'ids' => array_map(intval(...), array_values($valid['activityIds'])),
            ],
            'date' => isset($valid['date']) ? LocalTime::toUtc($valid['date'])->toIso8601ZuluString() : null,
            'grade' => isset($valid['grade']) ? (float) $valid['grade'] : null,
            'self' => $valid['self'] ?: null,
        ], fn ($value) => $value !== null);

        $this->store($criteria === [] ? null : ['match' => $valid['match']] + $criteria);
    }

    public function render(): View
    {
        $this->authorize('update', $this->course);

        return view('livewire.course-tools.completion-settings', [
            'sections' => $this->tracked()->groupBy('section_id')
                ->sortBy(fn (Collection $activities) => $activities->first()->section->place()),
            // The chosen activities may all have been hidden, or lost their tracking, since.
            'dropped' => ($chosen = $this->course->completion_criteria['activities']['ids'] ?? []) !== []
                && CourseCompletion::wanted($this->course, $chosen)->isEmpty(),
            'finished' => $this->course->enrolments()->active()->whereNotNull('completed_at')->count(),
        ])->layoutData(['course' => $this->course]);
    }

    /** @param  ?array<string, mixed>  $criteria */
    private function store(?array $criteria): void
    {
        $old = $this->course->completion_criteria;
        $this->course->update(['completion_criteria' => $criteria]);

        if ($this->course->wasChanged('completion_criteria')) {
            Audit::log('course.updated', $this->course, $this->course, ['changed' => ['completion_criteria'], 'old' => $old, 'new' => $criteria]);

            CheckCompletion::dispatch($this->course);
        }

        Flux::toast(variant: 'success', text: __('Course completion saved. Students are being checked again.'));
    }

    /** @return \Illuminate\Database\Eloquent\Collection<int, Activity> */
    private function tracked()
    {
        return Activity::where('course_id', $this->course->id)->where('completion_rule', '!=', CompletionRule::None)
            ->whereHas('section')->with('section.parentActivity.section')->orderBy('position')->get()
            ->each(fn (Activity $activity) => $activity->section->setRelation('course', $this->course));
    }
}
