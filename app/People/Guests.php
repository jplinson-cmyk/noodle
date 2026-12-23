<?php

namespace App\People;

use App\Models\Course;
use App\Models\EnrolmentMethod;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Support\Facades\Auth;

/** Signed-in people who read a course without being in it. They never post, hand in or appear in a list. */
final class Guests
{
    /** Whether the course lets guests in at all. */
    public static function welcome(Course $course): bool
    {
        return Settings::get('allow_guest_access') && $course->is_published && $course->hasStarted()
            && self::method($course)?->enabled;
    }

    /** Whether this person may read the course as a guest now. True too while a teacher tries out the guest role. */
    public static function reads(User $user, Course $course): bool
    {
        if (RoleSwitch::current($user, $course) === 'guest') {
            return true;
        }

        return $user->roleIn($course) === null && self::welcome($course)
            && (self::password($course) === null || self::unlocked($user, $course));
    }

    public static function password(Course $course): ?string
    {
        return self::method($course)?->settings['password'] ?? null;
    }

    public static function unlock(Course $course): void
    {
        session([self::key($course) => self::stamp($course)]);
    }

    private static function unlocked(User $user, Course $course): bool
    {
        return Auth::id() === $user->id && hash_equals(self::stamp($course), (string) session(self::key($course)));
    }

    private static function key(Course $course): string
    {
        return "guest_access.{$course->id}";
    }

    /** Changes with the password, so a new password asks everyone again. */
    private static function stamp(Course $course): string
    {
        return hash_hmac('sha256', $course->id.'|'.self::password($course), config('app.key'));
    }

    private static function method(Course $course): ?EnrolmentMethod
    {
        return $course->enrolmentMethods->firstWhere('type', 'guest');
    }
}
