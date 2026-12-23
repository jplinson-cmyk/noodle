<?php

use App\Models\Group;
use App\Models\QuizOverride;
use App\Quizzes\Attempts;
use Illuminate\Console\Scheduling\Schedule;

// No return value: one would stop the other listeners.
Group::deleting(function (Group $group): void {
    QuizOverride::where('group_id', $group->id)->delete();
});

return [
    'schedule' => fn (Schedule $schedule) => $schedule->call(fn () => Attempts::expireOverdue())
        ->name('submit-expired-quiz-attempts')
        ->everyMinute()
        ->withoutOverlapping(),
];
