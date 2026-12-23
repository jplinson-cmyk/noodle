<?php

namespace App\Livewire\Quizzes\Reports;

use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Models\QuizSlot;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;

/** What every page under Results shares: who may be here, the menu of reports and the group. */
trait ReportPage
{
    use PicksGroup;

    #[Locked]
    public Activity $activity;

    /** Runs after mount and before every action. */
    public function bootedReportPage(): void
    {
        abort_unless($this->activity->type === 'quiz' && $this->activity->course !== null, 404);

        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
    }

    /**
     * The questions of this quiz that carry a number, by their place in it.
     *
     * @return Collection<int, array{number: int, name: string, max: float, type: ?string}>
     */
    protected function questions(): Collection
    {
        $number = 0;

        return $this->activity->quiz->slots()->with('question.latestVersion')->get()
            ->reject(fn (QuizSlot $slot) => $slot->question?->type->value === 'description')
            ->mapWithKeys(function (QuizSlot $slot) use (&$number) {
                return [$slot->position => [
                    'number' => ++$number,
                    'name' => $slot->question?->latestVersion?->name ?? __('Random question'),
                    'max' => (float) $slot->mark,
                    'type' => $slot->question?->type->value,
                ]];
            });
    }

    protected function framed(View $view, string $heading): View
    {
        return $view->with('heading', $heading)
            ->title($heading.': '.$this->activity->title)
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity, 'wide' => true]);
    }
}
