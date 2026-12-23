<?php

use App\Grades\GradeBook;
use Illuminate\Console\Scheduling\Schedule;

return [
    'course_nav' => [
        ['label' => 'Grades', 'route' => 'grades.course', 'icon' => 'chart-bar', 'order' => 30, 'can' => 'viewGradebook', 'active' => ['grades.*']],
        ['label' => 'Grades', 'route' => 'grades.mine', 'icon' => 'chart-bar', 'order' => 30, 'can' => 'viewOwnGradebook'],
        ['label' => 'Learning outcomes', 'route' => 'grades.outcomes', 'icon' => 'light-bulb', 'order' => 110, 'can' => 'viewOwnGrades', 'more' => true],
    ],
    'admin' => [
        ['tab' => 'Grades', 'group' => 'Grades', 'label' => 'Scales', 'route' => 'admin.scales', 'order' => 10, 'can' => 'manage-settings'],
        ['tab' => 'Grades', 'group' => 'Grades', 'label' => 'Grade letters', 'route' => 'admin.letters', 'order' => 20, 'can' => 'manage-settings'],
    ],
    'schedule' => fn (Schedule $schedule) => $schedule->call(fn () => GradeBook::releaseDue())
        ->everyMinute()->name('grades-release-due')->withoutOverlapping(),
];
