<?php

namespace App\People;

use App\Audit\Audit;
use App\Enums\CourseRole;
use App\Models\Course;
use App\Models\User;
use Illuminate\Support\Facades\Auth;

/** Lets a teacher see one course the way another role sees it. It only ever takes rights away. */
final class RoleSwitch
{
    public const ROLES = ['student', 'assistant', 'guest'];

    /** The role being tried out in this course, or null. Only the signed-in person can be switched. */
    public static function current(User $user, Course $course): ?string
    {
        if (Auth::id() !== $user->id) {
            return null;
        }

        $role = session("role_switch.{$course->id}");

        // Someone who lost the right to teach meanwhile falls back to their own, smaller role.
        return in_array($role, self::ROLES, true) && self::allowed($user, $course) ? $role : null;
    }

    /** Reads the real role, whatever is being tried out now. */
    public static function allowed(User $user, Course $course): bool
    {
        return $user->managesSite() || $user->enrolledRole($course) === CourseRole::Teacher;
    }

    public static function start(Course $course, string $role): void
    {
        session(["role_switch.{$course->id}" => $role]);
        Audit::log('role.switched', $course, $course, ['role' => $role]);
    }

    public static function stop(Course $course): void
    {
        session()->forget("role_switch.{$course->id}");
    }
}
