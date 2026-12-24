<?php

use Addons\Groupchoice\GroupchoiceType;
use Addons\Groupchoice\Models\Choice;
use Addons\Groupchoice\Models\Option;
use App\Models\Group;

// No return value: one would stop the other listeners.
Group::deleting(function (Group $group): void {
    Option::where('group_id', $group->id)->delete();
});

return [
    'activity_types' => [GroupchoiceType::class],
    'content_tables' => [
        'groupchoice_choices' => ['activities', 'activity_id', Choice::class],
        'groupchoice_options' => ['activities', 'activity_id', Option::class],
    ],
];
