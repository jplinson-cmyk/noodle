<?php

namespace App\Personal;

use App\Models\Activity;
use App\Models\User;
use Illuminate\Foundation\Http\Events\RequestHandled;
use Illuminate\Support\Facades\DB;

/** Notes when a person last used the site, a course and an activity. Pages need no code for it. */
final class Visits
{
    public static function record(RequestHandled $event): void
    {
        $request = $event->request;
        $user = $request->isMethod('GET') && $event->response->getStatusCode() === 200 ? $request->user() : null;

        if (! $user instanceof User) {
            return;
        }

        if ($user->last_access_at === null || $user->last_access_at->lt(now()->subMinute())) {
            User::whereKey($user->id)->toBase()->update(['last_access_at' => now()]);
        }

        match ($request->route()?->getName()) {
            'courses.show' => self::course($user, self::id($request->route('course'))),
            'activities.show' => self::activity($user, self::id($request->route('activity'))),
            default => null,
        };
    }

    private static function course(User $user, int $courseId): void
    {
        DB::table('course_user_flags')->upsert(
            [['user_id' => $user->id, 'course_id' => $courseId, 'last_accessed_at' => now(), 'created_at' => now(), 'updated_at' => now()]],
            ['user_id', 'course_id'],
            ['last_accessed_at', 'updated_at'],
        );
    }

    private static function activity(User $user, int $activityId): void
    {
        self::course($user, (int) Activity::whereKey($activityId)->value('course_id'));

        DB::table('recent_items')->upsert(
            [['user_id' => $user->id, 'activity_id' => $activityId, 'visited_at' => now()]],
            ['user_id', 'activity_id'],
            ['visited_at'],
        );
    }

    /** Livewire pages keep the plain id in the route; others already hold the model. */
    private static function id(mixed $parameter): int
    {
        return (int) (is_object($parameter) ? $parameter->getKey() : $parameter);
    }

    public static function signedIn(User $user): void
    {
        User::whereKey($user->id)->toBase()->update(['first_login_at' => $user->first_login_at ?? now(), 'last_login_at' => now()]);
    }
}
