<?php

use App\Models\Group;
use App\Models\Record;
use App\Records\DatabaseType;

// Deleted entries let go of their group. Live ones keep it, so deleting the group is refused: without
// a group, entries made in separate groups would open to everyone.
Group::deleting(function (Group $group): void {
    Record::onlyTrashed()->where('group_id', $group->id)->update(['group_id' => null]);
});

return [
    'activity_types' => [DatabaseType::class],
];
