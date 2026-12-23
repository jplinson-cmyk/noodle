<?php

use App\Availability\Facts;
use App\Courses\CheckCompletion;
use App\Courses\CourseCompletion;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Grade;
use App\Models\GradeCategory;
use App\Models\GradeItem;
use App\Models\Section;
use Illuminate\Console\Scheduling\Schedule;

// Restrictions are worked out once per request, so whatever changes the answer starts them again.
foreach ([Activity::class, Section::class, ActivityCompletion::class, Grade::class, GradeItem::class] as $model) {
    $model::saved(Facts::forget(...));
    $model::deleted(Facts::forget(...));
}

// A mark, or releasing marks, can finish a course that asks for a course total.
Grade::saved(function (Grade $grade): void {
    $course = $grade->gradeItem?->course;

    if ($course && ($course->completion_criteria['grade'] ?? null) !== null && $grade->user) {
        CourseCompletion::evaluate($course, $grade->user);
    }
});
$recheck = function (GradeItem|GradeCategory $changed): void {
    if ($changed->course && ($changed->course->completion_criteria['grade'] ?? null) !== null) {
        CheckCompletion::dispatch($changed->course);
    }
};
GradeItem::updated(function (GradeItem $item) use ($recheck): void {
    if ($item->wasChanged(['is_visible', 'type', 'max_points', 'weight', 'extra_credit', 'category_id'])) {
        $recheck($item);
    }
});
GradeItem::deleted($recheck);
GradeCategory::updated($recheck);
GradeCategory::deleted($recheck);

return [
    'course_nav' => [
        ['label' => 'Course completion', 'route' => 'courses.completion.mine', 'icon' => 'check-circle', 'order' => 35, 'can' => 'viewOwnCompletion'],
        ['label' => 'Course completion', 'route' => 'courses.completion', 'icon' => 'check-circle', 'order' => 100, 'can' => 'update', 'more' => true],
        ['label' => 'Import', 'route' => 'courses.import', 'icon' => 'arrow-down-on-square', 'order' => 110, 'can' => 'update', 'more' => true],
        ['label' => 'Copy course', 'route' => 'courses.copy', 'icon' => 'document-duplicate', 'order' => 120, 'can' => 'copy', 'more' => true],
        ['label' => 'Reset course', 'route' => 'courses.reset', 'icon' => 'arrow-path', 'order' => 130, 'can' => 'update', 'more' => true],
    ],
    'course_reports' => [
        ['label' => 'Course completion', 'route' => 'courses.completion.report', 'order' => 40, 'can' => 'viewReports'],
    ],
    'notification_types' => [
        ['key' => 'course.copied', 'group' => 'Course', 'label' => 'A copy of a course you asked for is ready', 'mail' => true, 'staff' => true],
    ],
    'schedule' => fn (Schedule $schedule) => $schedule->call(fn () => CourseCompletion::evaluateDates())
        ->hourly()->name('course-completion-dates')->withoutOverlapping(),
];
