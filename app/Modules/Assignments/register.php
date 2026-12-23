<?php

use App\Assignments\AssignmentType;
use App\Assignments\DueReminders;
use Illuminate\Console\Scheduling\Schedule;

return [
    'activity_types' => [AssignmentType::class],
    'schedule' => fn (Schedule $schedule) => $schedule->call(fn () => DueReminders::send())
        ->hourly()->name('assignment-due-reminders')->withoutOverlapping(),
];
