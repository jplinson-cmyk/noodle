<?php

use Addons\Studytime\Models\Day;
use Addons\Studytime\StudyTime;
use App\Models\User;
use Illuminate\Console\Scheduling\Schedule;

User::updated(function (User $user): void {
    if ($user->wasChanged('erased_at') && $user->erased_at !== null) {
        Day::where('user_id', $user->id)->delete();
    }
});

return [
    'user_menu' => [['label' => 'Study time', 'route' => 'studytime.mine', 'icon' => 'clock', 'order' => 57, 'can' => null]],
    'course_reports' => [['label' => 'Study time', 'route' => 'studytime.course', 'order' => 40, 'can' => 'viewReports']],
    'blocks' => ['studytime' => ['label' => 'Study time this week', 'component' => 'studytime::week']],
    'own_data' => [fn (User $user): array => ['study_time' => StudyTime::ownData($user)]],
    'schedule' => function (Schedule $schedule): void {
        $schedule->call(fn () => StudyTime::fill())->dailyAt(StudyTime::RUNS)->name('studytime-days')->withoutOverlapping();
    },
];
