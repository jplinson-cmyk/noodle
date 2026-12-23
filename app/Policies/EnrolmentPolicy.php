<?php

namespace App\Policies;

use App\Enums\CourseRole;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\EnrolmentMethod;
use App\Models\User;
use App\People\EnrolmentMethods;
use Illuminate\Auth\Access\Response;

class EnrolmentPolicy extends Policy
{
    public function create(User $user, Course $course, CourseRole $role): Response
    {
        return $this->manages($user, $course, $role);
    }

    /** Both the old and the new role count, so a teacher cannot make or unmake a teacher. */
    public function update(User $user, Enrolment $enrolment, CourseRole $role): Response
    {
        $old = $this->manages($user, $enrolment->course, $enrolment->role);

        if ($old->allowed() && $role !== $enrolment->role && $role !== CourseRole::Student && $enrolment->user->claimsAddress()) {
            return Response::deny(__('This person has not confirmed their email address yet, so the account may belong to somebody else.'));
        }

        return $old->allowed() ? $this->manages($user, $enrolment->course, $role) : $old;
    }

    /** Switching, changing or deleting a method does the same to everyone in it, so one with teachers counts as a teacher. */
    public function changeMethod(User $user, EnrolmentMethod $method): Response
    {
        return $this->manages($user, $method->course, EnrolmentMethods::hasTeachers($method) ? CourseRole::Teacher : CourseRole::Student);
    }

    public function end(User $user, Enrolment $enrolment): Response
    {
        return $this->manages($user, $enrolment->course, $enrolment->role);
    }

    private function manages(User $user, ?Course $course, CourseRole $role): Response
    {
        $allowed = $course && $user->canTeach($course) && ($role !== CourseRole::Teacher || $user->managesSite());

        return $allowed ? Response::allow() : $this->refuse($user, $course);
    }
}
