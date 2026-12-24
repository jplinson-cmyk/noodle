<?php

use Addons\Reminders\Models\Rule;
use Addons\Reminders\Models\Sent;
use Addons\Reminders\Reminders;
use App\Models\Course;
use App\Models\User;
use Illuminate\Console\Scheduling\Schedule;

// A backup with people brings old visits along. Without this, everybody would hear on the day the course is published.
Course::updated(function (Course $course): void {
    if ($course->is_published && $course->wasChanged(['is_published', 'deleted_at'])) {
        Rule::where('course_id', $course->id)->update(['open_since' => now()]);
    }
});
User::updated(function (User $user): void {
    if ($user->wasChanged('erased_at') && $user->erased_at !== null) {
        Sent::where('user_id', $user->id)->delete();
    }
});

return [
    'course_nav' => [
        ['label' => 'Reminders', 'route' => 'reminders.course', 'icon' => 'bell', 'order' => 108, 'can' => 'update', 'more' => true],
    ],
    'notification_types' => [
        ['key' => 'reminders.study', 'group' => 'Course', 'label' => 'Reminders when you stay away from a course or have work due', 'mail' => true],
    ],
    'schedule' => function (Schedule $schedule): void {
        $schedule->call(function (): void {
            Reminders::send();
        })->dailyAt(Reminders::HOUR.':00')->name('reminders-send')->withoutOverlapping();
    },
    'content_tables' => ['reminders_rules' => ['courses', 'course_id', Rule::class]],
    'own_data' => [fn (User $user): array => ['reminders' => Reminders::ownData($user)]],
];
