<?php

namespace App\Livewire\Quizzes\Authoring\Concerns;

use App\Models\Course;
use App\Models\Question;
use App\Models\QuestionCategory;
use App\Quizzes\Authoring\Bank;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;

/** For the question bank pages of a course. Only staff who may edit the course get in, and only its own questions are found. */
trait WorksInBank
{
    #[Locked]
    public Course $course;

    /** Runs after mount and before every action. */
    public function bootedWorksInBank(): void
    {
        abort_if($this->course->trashed(), 404);

        Gate::authorize('update', $this->course);
    }

    protected function question(int $id): Question
    {
        return Bank::questions($this->course)->findOrFail($id);
    }

    protected function category(int|string|null $id): QuestionCategory
    {
        return QuestionCategory::where('course_id', $this->course->id)->findOrFail((int) $id);
    }

    /** @return list<array{label: string, url: string, current: bool}> */
    protected function bankTabs(): array
    {
        return array_map(fn (string $route, string $label) => [
            'label' => $label, 'url' => route($route, $this->course), 'current' => request()->routeIs($route),
        ], ['courses.questions', 'courses.questions.categories', 'courses.questions.import', 'courses.questions.export'],
            [__('Questions'), __('Categories'), __('Import'), __('Export')]);
    }
}
