<?php

use Addons\Levels\Models\ActivityPoints;
use Addons\Levels\Models\CourseRules;
use Addons\Levels\Models\Shown;
use Addons\Levels\Points;
use App\Models\Course;
use App\Models\User;
use Illuminate\Support\Facades\Gate;

// Guests who only read a course have no points and see none.
Gate::define('levels-view', fn (User $user, Course $course): bool => ($user->canMark($course) || $user->learnsIn($course))
    && $user->can('view', $course) && CourseRules::of($course)->is_on);

User::updated(function (User $user): void {
    if ($user->wasChanged('erased_at') && $user->erased_at !== null) {
        Shown::where('user_id', $user->id)->delete();
    }
});

return [
    'course_nav' => [
        ['label' => 'Points', 'route' => 'levels.course', 'icon' => 'star', 'order' => 55, 'can' => 'levels-view'],
        ['label' => 'Points settings', 'route' => 'levels.settings', 'icon' => 'star', 'order' => 105, 'can' => 'update', 'more' => true],
    ],
    'blocks' => ['levels' => ['label' => 'Points and levels', 'component' => 'levels::block']],
    'content_tables' => [
        'levels_courses' => ['courses', 'course_id', CourseRules::class],
        'levels_activities' => ['activities', 'activity_id', ActivityPoints::class],
    ],
    'people_tables' => ['levels_shown' => ['courses', 'course_id', Shown::class]],
    'own_data' => [fn (User $user): array => ['levels' => Points::ownData($user)]],
];
