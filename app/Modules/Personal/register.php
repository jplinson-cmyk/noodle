<?php

use App\Badges\Badges;
use App\Models\ActivityCompletion;
use App\Models\Badge;
use App\Models\CalendarEvent;
use App\Models\Enrolment;
use App\Models\Group;
use App\Models\User;
use App\Personal\PersonalData;
use App\Personal\Subscriptions;
use App\Personal\Visits;
use Illuminate\Auth\Events\Login;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Http\Events\RequestHandled;
use Illuminate\Support\Facades\Event;

Event::listen(RequestHandled::class, Visits::record(...));
Event::listen(Login::class, fn (Login $event) => $event->user instanceof User ? Visits::signedIn($event->user) : null);

User::updated(function (User $user): void {
    if ($user->wasChanged('erased_at') && $user->erased_at !== null) {
        PersonalData::erase($user);
    }
});

// Returns nothing on purpose: any answer would stop the listeners of the other parts.
Group::deleting(function (Group $group): void {
    CalendarEvent::where('group_id', $group->id)->delete();
});
ActivityCompletion::created(fn (ActivityCompletion $done) => Badges::review(person: $done->user, courseId: $done->activity->course_id));
Enrolment::updated(function (Enrolment $enrolment): void {
    if ($enrolment->wasChanged('completed_at') && $enrolment->completed_at !== null) {
        Badges::review(person: $enrolment->user, courseId: $enrolment->course_id);
    }
});

return [
    'user_menu' => [
        ['label' => 'Profile', 'route' => 'user.show', 'icon' => 'user', 'order' => 20, 'can' => null],
        ['label' => 'Grades', 'route' => 'grades.overview', 'icon' => 'clipboard-document-list', 'order' => 30, 'can' => null],
        ['label' => 'Calendar', 'route' => 'calendar', 'icon' => 'calendar-days', 'order' => 40, 'can' => null],
        ['label' => 'Private files', 'route' => 'user.files', 'icon' => 'folder', 'order' => 50, 'can' => null],
        ['label' => 'Reports', 'route' => 'user.reports', 'icon' => 'chart-bar', 'order' => 60, 'can' => null],
        ['label' => 'Preferences', 'route' => 'preferences', 'icon' => 'cog-6-tooth', 'order' => 100, 'can' => null],
    ],
    'course_nav' => [
        ['label' => 'Badges', 'route' => 'badges.course', 'icon' => 'trophy', 'order' => 90, 'can' => 'view', 'more' => true, 'active' => ['badges.create', 'badges.edit']],
    ],
    'admin' => [
        ['tab' => 'General', 'group' => 'Badges', 'label' => 'Site badges', 'route' => 'badges.site', 'order' => 60, 'can' => ['create', Badge::class]],
    ],
    'schedule' => function (Schedule $schedule): void {
        $schedule->call(fn () => Badges::review())->hourly()->name('badges-review')->withoutOverlapping();
        $schedule->call(fn () => Subscriptions::refreshDue())->everyFifteenMinutes()->name('calendar-imports')->withoutOverlapping();
    },
];
