<?php

use App\Livewire\Groups;
use App\Livewire\People\EnrolmentOptions;
use App\Livewire\People\SwitchRole;
use App\Livewire\Reports;
use App\Models\Course;
use App\People\RoleSwitch;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Route;

Route::prefix('/courses/{course}')->group(function () {
    Route::livewire('/groups', Groups\Manage::class)->name('courses.groups');
    Route::livewire('/groups/auto-create', Groups\AutoCreateGroups::class)->name('courses.groups.auto');
    Route::livewire('/groups/overview', Groups\Overview::class)->name('courses.groups.overview');
    Route::livewire('/groups/{group}/members', Groups\Members::class)->where('group', '[0-9]{1,18}')->name('courses.groups.members');
    Route::livewire('/groupings', Groups\Groupings::class)->name('courses.groupings');

    Route::livewire('/enrolment-methods', EnrolmentOptions::class)->name('courses.enrolments');

    Route::livewire('/switch-role', SwitchRole::class)->name('courses.switch-role');
    // A plain form can sit in the strip above every page.
    Route::post('/switch-role/reset', function (Course $course) {
        Gate::authorize('switchRole', $course);
        RoleSwitch::stop($course);

        return to_route('courses.show', $course);
    })->name('courses.switch-role.reset');

    Route::livewire('/reports', Reports\Index::class)->name('courses.reports');
    Route::livewire('/reports/logs', Reports\Logs::class)->name('reports.logs');
    Route::livewire('/reports/live-logs', Reports\LiveLogs::class)->name('reports.live-logs');
    Route::livewire('/reports/activity', Reports\ActivityReport::class)->name('reports.activity');
    Route::livewire('/reports/participation', Reports\Participation::class)->name('reports.participation');
    Route::livewire('/reports/activity-completion', Reports\ActivityCompletionReport::class)->name('reports.activity-completion');
});
