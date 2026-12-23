<?php

use App\Forums\Digests;
use App\Forums\Tracking;
use App\Models\Conversation;
use App\Models\Group;
use App\Models\User;
use App\Notifications\Registry;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Notifications\Events\NotificationSending;
use Illuminate\Support\Facades\Event;

// False stops one channel of one notice. Null lets other listeners decide.
Event::listen(function (NotificationSending $event) {
    return $event->notifiable instanceof User && ! Registry::allows($event->notifiable, $event->notification, $event->channel) ? false : null;
});

// The messages of a deleted group stay on record, with nobody able to open them. No return value: one would stop the other listeners.
Group::deleting(function (Group $group): void {
    Conversation::where('group_id', $group->id)->update(['group_id' => null]);
});

return [
    'schedule' => function (Schedule $schedule): void {
        $schedule->call(fn () => Digests::send())->name('forum-digests')->dailyAt('17:00')->withoutOverlapping();
        $schedule->call(fn () => Tracking::prune())->name('old-read-marks')->daily();
    },
];
