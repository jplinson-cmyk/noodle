<?php

namespace Addons\Checklist\Livewire;

use Addons\Checklist\Checklists;
use Addons\Checklist\Models\ChecklistItem;
use App\Grades\GradeBook;
use App\Groups\PicksGroup;
use App\Models\Activity;
use App\Models\User;
use App\People\Download;
use App\Support\LocalTime;
use Illuminate\Contracts\View\View as Page;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;
use Symfony\Component\HttpFoundation\StreamedResponse;

/** How far every student is with the list. */
class Overview extends Component
{
    use PicksGroup, WithPagination;

    #[Locked]
    public Activity $activity;

    public function mount(Activity $activity): void
    {
        abort_unless($activity->type === 'checklist', 404);
    }

    public function booted(): void
    {
        Gate::authorize('view', $this->activity);
        Gate::authorize('viewReports', $this->activity->course);
    }

    /** Everyone in the chosen group, not only this page. */
    public function download(string $format): StreamedResponse
    {
        abort_unless(in_array($format, ['csv', 'xlsx'], true), 422);
        Download::start('checklist.students.downloaded', $this->activity, $this->activity->course);

        $items = Checklists::items($this->activity);
        $columns = $items->where('kind', '!=', 'heading')->values();
        $counts = Checklists::of($this->activity)->counts();

        return Download::table($format, "{$this->activity->title} checklist", [
            __('Name'), __('Email'), __('Done'), __('Out of'),
            // With a number, because two items may have the same text.
            ...$columns->map(fn (ChecklistItem $item, int $index) => ($index + 1).'. '.$item->text),
        ], $this->students()->get()->chunk(100)->flatMap(function (Collection $some) use ($items, $columns, $counts) {
            $ticks = Checklists::ticks($items, $some->modelKeys());

            return $some->map(fn (User $student) => [
                $student->name, $student->email, ...array_values(Checklists::progress($items, $ticks[$student->id] ?? [], $counts)),
                ...$columns->map(function (ChecklistItem $item) use ($ticks, $student, $counts) {
                    $date = $ticks[$student->id][$item->id]->{$counts} ?? null;

                    // When an activity was finished can tell whose work it is while names are hidden, so that is not here.
                    return $date && $item->linkedActivity ? __('Done') : (string) LocalTime::display($date);
                }),
            ])->values();
        }));
    }

    public function render(): Page
    {
        $list = Checklists::of($this->activity);
        $items = Checklists::items($this->activity);
        $students = $this->students()->paginate(50);
        $ticks = Checklists::ticks($items, $students->modelKeys());

        return view('checklist::livewire.overview', [
            'both' => $list->who_ticks === 'both',
            'empty' => $items->where('kind', '!=', 'heading')->isEmpty(),
            'students' => $students,
            'progress' => fn (User $student, ?string $column = null) => Checklists::progress($items, $ticks[$student->id] ?? [], $column ?? $list->counts()),
        ])->title(__('Students: :title', ['title' => $this->activity->title]))
            ->layoutData(['course' => $this->activity->course, 'activity' => $this->activity]);
    }

    /** @return Builder<User> the students this member of staff may see, of the chosen group if any */
    private function students(): Builder
    {
        return $this->limitToGroup(GradeBook::students($this->activity->course), $this->activity, 'users.id');
    }
}
