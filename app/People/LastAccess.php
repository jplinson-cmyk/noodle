<?php

namespace App\People;

use App\Audit\Audit;
use App\Models\Activity;
use App\Models\Course;
use App\Models\Enrolment;
use Illuminate\Foundation\Http\Events\RequestHandled;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;

/** "Last access to course", noted after a course or activity page was shown. At most once in five minutes for each person. */
final class LastAccess
{
    private const EVERY = 300;

    public function handle(RequestHandled $event): void
    {
        $request = $event->request;

        if (! $request->isMethod('GET') || $event->response->getStatusCode() !== 200 || ! Auth::check()
            || ! $request->routeIs('courses.show', 'activities.show')) {
            return;
        }

        $target = $request->route($request->routeIs('courses.show') ? 'course' : 'activity');
        // A Livewire page keeps the plain id in the route when it reads the record itself.
        $course = match (true) {
            $target instanceof Course => $target,
            is_object($target) => $target->course,
            $request->routeIs('courses.show') => Course::find($target),
            default => Activity::find($target)?->course,
        };

        if (! $course || ! Cache::add("last-access.{$course->id}.".Auth::id(), true, self::EVERY)) {
            return;
        }

        Enrolment::where('course_id', $course->id)->where('user_id', Auth::id())->toBase()->update(['last_accessed_at' => now()]);

        if ($request->routeIs('courses.show')) {
            Audit::log('course.viewed', $course, $course);
        }
    }
}
