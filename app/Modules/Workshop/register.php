<?php

use App\Models\Activity;
use App\Workshop\Phases;
use App\Workshop\WorkshopType;
use Illuminate\Console\Scheduling\Schedule;

// These return nothing: a listener that returns false stops the listeners after it.
Activity::updated(function (Activity $activity): void {
    if ($activity->wasChanged('title')) {
        WorkshopType::follow($activity, 'renamed');
    }
});
Activity::deleted(function (Activity $activity): void {
    WorkshopType::follow($activity, 'deleted');
});
Activity::restored(function (Activity $activity): void {
    WorkshopType::follow($activity, 'restored');
});

return [
    'activity_types' => [WorkshopType::class],
    'schedule' => fn (Schedule $schedule) => $schedule->call(fn () => Phases::runDue())
        ->everyFiveMinutes()->name('workshop-phases')->withoutOverlapping(),
];
