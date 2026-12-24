<?php

use Addons\Checklist\Checklists;
use Addons\Checklist\ChecklistType;
use Addons\Checklist\Models\Checklist;
use Addons\Checklist\Models\ChecklistItem;
use Addons\Checklist\Models\ChecklistTick;
use App\Models\ActivityCompletion;
use App\Models\User;

// Nothing is returned here: a returned false would stop the listeners of the core.
ActivityCompletion::created(function (ActivityCompletion $completion): void {
    Checklists::follow($completion);
});

User::updated(function (User $user): void {
    if ($user->wasChanged('erased_at') && $user->erased_at !== null) {
        ChecklistTick::where('user_id', $user->id)->delete();
    }
});

return [
    'activity_types' => [ChecklistType::class],
    'content_tables' => [
        'checklist_lists' => ['activities', 'activity_id', Checklist::class],
        'checklist_items' => ['activities', 'activity_id', ChecklistItem::class],
    ],
    'people_tables' => [
        'checklist_ticks' => ['checklist_items', 'checklist_item_id', ChecklistTick::class],
    ],
    'own_data' => [fn (User $user): array => ['checklists' => Checklists::ownData($user)]],
];
