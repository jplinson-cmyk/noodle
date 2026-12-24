<?php

use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\User;
use App\People\EnrolmentMethods;
use App\People\LastAccess;
use App\People\RoleSwitch;
use Illuminate\Auth\Access\Response;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Http\Events\RequestHandled;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Gate;

Event::listen(RequestHandled::class, LastAccess::class);

Course::updated(EnrolmentMethods::followCourse(...));

// A teacher trying out a role hands nothing in and leaves no progress behind.
Gate::before(fn (User $user, string $ability, array $on) => in_array($ability, ['participate', 'complete'], true)
    && ($on[0] ?? null) instanceof Activity && $on[0]->course && RoleSwitch::current($user, $on[0]->course) !== null
        ? Response::deny(__('You are trying out a role, so nothing is saved.')) : null);
ActivityCompletion::creating(fn (ActivityCompletion $done) => Auth::id() === $done->user_id
    && RoleSwitch::current(Auth::user(), $done->activity->course) !== null ? false : null);

return [
    'course_nav' => [
        ['label' => 'Reports', 'route' => 'courses.reports', 'icon' => 'chart-bar', 'order' => 50, 'can' => 'viewReports', 'active' => ['reports.*', 'courses.completion.report', 'studytime.course']],
        ['label' => 'Groups', 'route' => 'courses.groups', 'icon' => 'user-group', 'order' => 110, 'can' => 'viewGroups', 'more' => true, 'active' => ['courses.groups.*', 'courses.groupings']],
        ['label' => 'Enrolment methods', 'route' => 'courses.enrolments', 'icon' => 'key', 'order' => 120, 'can' => 'update', 'more' => true],
        ['label' => 'Switch role', 'route' => 'courses.switch-role', 'icon' => 'eye', 'order' => 200, 'can' => 'switchRole', 'more' => true],
    ],
    'course_reports' => [
        ['label' => 'Logs', 'route' => 'reports.logs', 'order' => 10, 'can' => 'viewLogs'],
        ['label' => 'Live logs', 'route' => 'reports.live-logs', 'order' => 15, 'can' => 'viewLogs'],
        ['label' => 'Activity report', 'route' => 'reports.activity', 'order' => 20, 'can' => 'viewReports'],
        ['label' => 'Course participation', 'route' => 'reports.participation', 'order' => 25, 'can' => 'viewReports'],
        ['label' => 'Activity completion', 'route' => 'reports.activity-completion', 'order' => 35, 'can' => 'viewReports'],
    ],
    'schedule' => function (Schedule $schedule): void {
        $schedule->call(fn () => EnrolmentMethods::warnAboutEndings())->hourly()->name('enrolment-endings')->withoutOverlapping();
        $schedule->call(fn () => EnrolmentMethods::syncCohorts())->everyMinute()->name('cohort-sync')->withoutOverlapping();
    },
];
