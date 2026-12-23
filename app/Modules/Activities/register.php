<?php

use App\Feedback\FeedbackType;
use App\Glossary\GlossaryType;
use App\Lesson\Attempts;
use App\Lesson\LessonType;
use App\Lti\LtiType;
use Illuminate\Console\Scheduling\Schedule;

return [
    'activity_types' => [FeedbackType::class, GlossaryType::class, LessonType::class, LtiType::class],
    'admin' => [
        ['tab' => 'Plugins', 'group' => 'Activities', 'label' => 'External tools', 'route' => 'admin.lti-tools', 'order' => 20, 'can' => 'manage-settings'],
    ],
    'course_nav' => [
        ['label' => 'External tools', 'route' => 'courses.lti-tools', 'icon' => 'puzzle-piece', 'order' => 115, 'can' => 'update', 'more' => true],
    ],
    'schedule' => fn (Schedule $schedule) => $schedule->call(fn () => Attempts::finishAbandoned())
        ->everyFiveMinutes()->name('lesson-attempts-finish')->withoutOverlapping(),
];
