<?php

namespace Addons\Checklist\Livewire;

use Addons\Checklist\Checklists;
use Addons\Checklist\Models\ChecklistItem;
use App\Models\Activity;
use App\Models\User;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;

/** The list of one person, for checklist::items. */
trait ShowsList
{
    #[Locked]
    public Activity $activity;

    /** @var array<int, bool> by item id. Read again for every answer, so a change in the browser is only a request for one tick. */
    public array $ticked = [];

    /**
     * @param  ?string  $changes  whose ticks this page can change: by_student, by_teacher or nobody's
     * @return array<string, mixed>
     */
    private function listOf(User $person, ?string $changes): array
    {
        $list = Checklists::of($this->activity);
        $changes = $changes !== null && $list->takes($changes) ? $changes : null;
        $items = Checklists::items($this->activity);
        $ticks = Checklists::ticks($items, [$person->id])[$person->id] ?? [];

        $this->ticked = $changes === null ? [] : $items->where('kind', '!=', 'heading')->whereNull('linkedActivity')
            ->mapWithKeys(fn (ChecklistItem $item) => [$item->id => isset($ticks[$item->id]->{$changes})])->all();

        return [
            'list' => $list,
            'items' => $items,
            'ticks' => $ticks,
            'changes' => $changes,
            'progress' => Checklists::progress($items, $ticks, $list->counts()),
            // The name of an activity that this person may not know about stays out.
            'openable' => Activity::visibleTo(Auth::user())->whereIn('activities.id', $items->pluck('linkedActivity.id')->filter())->pluck('activities.id'),
        ];
    }
}
