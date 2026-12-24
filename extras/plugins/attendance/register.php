<?php

use Addons\Attendance\Attendance;
use Addons\Attendance\AttendanceType;
use Addons\Attendance\Models\Mark;
use Addons\Attendance\Models\Session;
use Addons\Attendance\Models\Sheet;
use App\Models\User;

User::updated(function (User $user): void {
    if ($user->wasChanged('erased_at') && $user->erased_at !== null) {
        Attendance::erase($user);
    }
});

return [
    'activity_types' => [AttendanceType::class],
    'content_tables' => ['attendance_sheets' => ['activities', 'activity_id', Sheet::class]],
    'people_tables' => [
        'attendance_sessions' => ['activities', 'activity_id', Session::class],
        'attendance_marks' => ['attendance_sessions', 'attendance_session_id', Mark::class],
    ],
    'own_data' => [fn (User $user): array => ['attendance' => Attendance::ownData($user)]],
];
