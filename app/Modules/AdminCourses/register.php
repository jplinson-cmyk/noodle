<?php

use App\Backups\Backups;
use App\Backups\SiteBackup;
use App\Courses\Categories;
use App\Models\Backup;
use App\Models\Category;
use App\Models\Course;
use App\Models\ScheduledRun;
use App\Modules\AdminCourses\Maintenance;
use App\Modules\AdminCourses\ScheduledTasks;
use App\Modules\AdminCourses\Sender;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Mail\Events\MessageSending;
use Illuminate\Support\Facades\Event;

ScheduledTasks::listen();
Event::listen(MessageSending::class, Sender::apply(...));

// A course that is moved into a hidden category, published in one or brought back in one, stays a draft.
Course::saving(function (Course $course): void {
    if ($course->isDirty(['category_id', 'is_published', 'deleted_at'])) {
        Categories::followHidden($course);
    }
});

// Through the kernel, because it replaces the router's own lists. On the web group, so it covers Livewire too.
$close = fn (Kernel $kernel) => $kernel->appendMiddlewareToGroup('web', Maintenance::class);
app()->resolved(Kernel::class) ? $close(app(Kernel::class)) : app()->afterResolving(Kernel::class, $close);

return [
    'admin' => [
        ['tab' => 'Courses', 'group' => 'Courses', 'label' => 'Manage courses and categories', 'route' => 'admin.courses', 'order' => 10, 'can' => ['create', Category::class]],
        ['tab' => 'Courses', 'group' => 'Courses', 'label' => 'Add a category', 'route' => 'admin.categories.create', 'order' => 20, 'can' => ['create', Category::class]],
        ['tab' => 'Courses', 'group' => 'Backup', 'label' => 'Backups', 'route' => 'admin.backups', 'order' => 40, 'can' => ['viewAny', Backup::class]],
        ['tab' => 'Courses', 'group' => 'Backup', 'label' => 'Restore a course', 'route' => 'admin.restore', 'order' => 50, 'can' => ['create', Course::class]],
        ['tab' => 'Server', 'group' => 'Email', 'label' => 'Test outgoing email', 'route' => 'admin.mail', 'order' => 11, 'can' => 'manage-settings'],
        ['tab' => 'Server', 'group' => 'Server', 'label' => 'Scheduled tasks', 'route' => 'admin.tasks', 'order' => 30, 'can' => 'manage-settings'],
    ],
    'course_nav' => [
        ['label' => 'Backup', 'route' => 'courses.backups', 'icon' => 'archive-box', 'order' => 95, 'can' => 'update', 'more' => true],
    ],
    'schedule' => function (Schedule $schedule): void {
        $schedule->call(fn () => Backups::nightly())->dailyAt('02:00')->name('course-backups')->withoutOverlapping();
        // Looked at often, because a PC that is only on for an hour would miss a fixed time.
        $schedule->call(fn () => SiteBackup::make())->everyFiveMinutes()->when(fn () => SiteBackup::due())->name('whole-site-backup-once-a-day')->withoutOverlapping(60);
        $schedule->command('model:prune', ['--model' => [ScheduledRun::class]])->daily()->name('old-task-runs');
        // They hold the emails and names that a job was about.
        $schedule->command('queue:prune-failed', ['--hours' => 30 * 24])->daily()->name('old-failed-jobs');
    },
];
