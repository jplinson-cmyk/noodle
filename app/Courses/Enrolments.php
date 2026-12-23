<?php

namespace App\Courses;

use App\Audit\Audit;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use App\Notifications\Courses\AddedToCourse;
use Carbon\CarbonInterface;
use Illuminate\Notifications\DatabaseNotification;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Notification;

/**
 * The only writer of enrolments, apart from their completed_at. Callers authorise first.
 */
class Enrolments
{
    /**
     * Enrol someone, or bring back an enrolment that ended. False when they are already in the course.
     *
     * @param  array{starts_at?: ?CarbonInterface, ends_at?: ?CarbonInterface, method?: string, method_id?: ?int}  $with
     */
    public static function add(Course $course, User $user, CourseRole $role, array $with = []): bool
    {
        $values = [
            'role' => $role, 'status' => 'active', 'starts_at' => null, 'ends_at' => null, 'expiry_warned_at' => null,
            'method' => 'manual', 'method_id' => null, 'enrolled_by' => Auth::id(), ...$with,
        ];
        $values['method_enabled'] = ! $course->enrolmentMethods()->where('type', $values['method'])
            ->when($values['method_id'], fn ($query, $id) => $query->whereKey($id))->where('enabled', false)->exists();

        $enrolment = $course->enrolments()->firstOrCreate(['user_id' => $user->id], $values);

        // Conditional update: two requests at once bring the person back only once.
        if (! $enrolment->wasRecentlyCreated && ! Enrolment::query()
            ->whereKey($enrolment->id)
            ->whereNotNull('ended_at')
            ->update([...$values, 'ended_at' => null, 'created_at' => now()])) {
            return false;
        }

        Audit::log('enrolment.added', $user, $course, ['role' => $role->value, 'method' => $values['method']]);

        // Students added to a draft hear about it when it is published.
        if ($user->id !== Auth::id() && ($course->is_published || $role !== CourseRole::Student)) {
            $user->notify(new AddedToCourse($course));
        }

        return true;
    }

    /** Change whether and when an enrolment gives access. */
    public static function edit(Enrolment $enrolment, string $status, ?CarbonInterface $starts, ?CarbonInterface $ends): void
    {
        $enrolment->fill(['status' => $status, 'starts_at' => $starts, 'ends_at' => $ends]);

        if ($enrolment->isDirty('ends_at')) {
            $enrolment->expiry_warned_at = null;
        }

        if (! $enrolment->isDirty()) {
            return;
        }

        $enrolment->save();

        Audit::log('enrolment.updated', $enrolment->user, $enrolment->course, [
            'status' => $status, 'starts_at' => $starts?->toIso8601String(), 'ends_at' => $ends?->toIso8601String(),
        ]);
    }

    public static function changeRole(Enrolment $enrolment, CourseRole $role): void
    {
        $old = $enrolment->role;

        if ($old === $role) {
            return;
        }

        $enrolment->update(['role' => $role]);

        Audit::log('enrolment.role_changed', $enrolment->user, $enrolment->course, ['old' => $old->value, 'new' => $role->value]);
    }

    public static function end(Enrolment $enrolment): void
    {
        if ($enrolment->ended_at !== null) {
            return;
        }

        $enrolment->update(['ended_at' => now()]);
        Groups::leaveAll($enrolment->course, $enrolment->user);

        Audit::log('enrolment.ended', $enrolment->user, $enrolment->course, ['role' => $enrolment->role->value]);
    }

    /**
     * Tell students who have not yet heard that they are in this course.
     */
    public static function tellWaitingStudents(Course $course): void
    {
        $students = User::query()
            ->whereIn('id', $course->enrolments()->active()->where('role', CourseRole::Student)->select('user_id'))
            ->whereNull('suspended_at')
            ->get();

        $told = DatabaseNotification::query()
            ->where('type', AddedToCourse::TYPE)
            ->where('notifiable_type', (new User)->getMorphClass())
            ->whereIn('notifiable_id', $students->modelKeys())
            ->get()
            ->filter(fn (DatabaseNotification $notice) => ($notice->data['course_id'] ?? null) === $course->id)
            ->pluck('notifiable_id');

        Notification::send($students->except($told->all()), new AddedToCourse($course));
    }
}
