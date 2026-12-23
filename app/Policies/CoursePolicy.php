<?php

namespace App\Policies;

use App\Courses\CourseCompletion;
use App\Models\Course;
use App\Models\User;
use App\People\EnrolmentMethods;
use App\People\Guests;
use App\People\RoleSwitch;
use App\Settings\Settings;
use App\Support\LocalTime;
use Illuminate\Auth\Access\Response;

class CoursePolicy extends Policy
{
    public function create(User $user): bool
    {
        return $user->managesSite();
    }

    public function delete(User $user, Course $course): Response
    {
        return $user->managesSite() ? Response::allow() : $this->refuse($user, $course);
    }

    public function restore(User $user, Course $course): Response
    {
        return $user->managesSite() ? Response::allow() : Response::denyAsNotFound();
    }

    public function seeInCatalogue(User $user, Course $course): Response
    {
        if ($course->trashed()) {
            return Response::denyAsNotFound();
        }

        $listed = $course->is_published && ($course->self_enrolment || $user->learnsIn($course) || Guests::welcome($course));

        return $user->canMark($course) || $listed ? Response::allow() : Response::denyAsNotFound();
    }

    /** A page that is still open reloads a deleted course as if it were still there, so that is refused here. */
    public function view(User $user, Course $course): Response
    {
        if ($course->trashed()) {
            return Response::denyAsNotFound();
        }

        if ($user->canMark($course)) {
            return Response::allow();
        }

        // A teacher trying out another role may also look at a draft.
        if (Guests::reads($user, $course) || RoleSwitch::current($user, $course) !== null) {
            return Response::allow();
        }

        if (! $user->learnsIn($course)) {
            return $this->seeInCatalogue($user, $course)->allowed()
                ? Response::deny(__('Join this course to see what is inside.'))
                : Response::denyAsNotFound();
        }

        if (! $course->is_published) {
            return Response::denyAsNotFound();
        }

        return $course->hasStarted()
            ? Response::allow()
            : Response::deny(__('This course starts on :date.', ['date' => LocalTime::display($course->starts_at, $user)]));
    }

    /** Settings, publishing, sections and activity order. */
    public function update(User $user, Course $course): Response
    {
        return $user->canTeach($course) ? Response::allow() : $this->refuse($user, $course);
    }

    /** People still listed in the course have nothing to join, suspended ones too. Someone unenrolled may join again: suspend them to keep them out. */
    public function selfEnrol(User $user, Course $course, #[\SensitiveParameter] ?string $key = null): Response
    {
        if (! $course->is_published || ! $course->self_enrolment) {
            return Response::denyAsNotFound();
        }

        return EnrolmentMethods::selfClosedBecause($course) === null
            && EnrolmentMethods::accepts($course, $key)
            && $course->enrolments()->whereNull('ended_at')->where('user_id', $user->getKey())->doesntExist()
                ? Response::allow()
                : Response::deny();
    }

    /** The class list: staff see everything, students only names, roles and groups, and only if the site allows it. */
    public function seeParticipants(User $user, Course $course): Response
    {
        return $user->learnsIn($course) && Settings::get('students_see_participants')
            ? $this->view($user, $course)
            : $this->viewParticipants($user, $course);
    }

    public function viewGroups(User $user, Course $course): Response
    {
        return $this->staff($user, $course);
    }

    public function manageGroups(User $user, Course $course): Response
    {
        return $this->update($user, $course);
    }

    /** Logs say who did what and when, so they are for teachers, not assistants. */
    public function viewLogs(User $user, Course $course): Response
    {
        return $this->update($user, $course);
    }

    /** Goes by the real role, so someone trying out a role can come back. */
    public function switchRole(User $user, Course $course): Response
    {
        return RoleSwitch::allowed($user, $course) ? Response::allow() : $this->refuse($user, $course);
    }

    public function viewParticipants(User $user, Course $course): Response
    {
        return $this->staff($user, $course);
    }

    public function viewReports(User $user, Course $course): Response
    {
        return $this->staff($user, $course);
    }

    public function viewGradebook(User $user, Course $course): Response
    {
        return $this->staff($user, $course);
    }

    public function viewOwnGrades(User $user, Course $course): Response
    {
        return $user->learnsIn($course) ? $this->view($user, $course) : $this->refuse($user, $course);
    }

    /** The gradebook page, which a teacher can switch off for students in the course settings. */
    public function viewOwnGradebook(User $user, Course $course): Response
    {
        return $course->show_grades ? $this->viewOwnGrades($user, $course) : $this->refuse($user, $course);
    }

    /** A copy is a new course, so it takes both. */
    public function copy(User $user, Course $course): Response
    {
        return $this->create($user) ? $this->update($user, $course) : $this->refuse($user, $course);
    }

    /** The student's page about what finishes the course, when a teacher has set conditions. */
    public function viewOwnCompletion(User $user, Course $course): Response
    {
        return $user->learnsIn($course) && $course->tracksCompletion() && $course->completion_criteria !== null
            ? $this->view($user, $course)
            : $this->refuse($user, $course);
    }

    /** "I have finished this course", where the conditions ask the student to say so. */
    public function completeSelf(User $user, Course $course): Response
    {
        return CourseCompletion::allowsSelf($course) ? $this->viewOwnCompletion($user, $course) : $this->refuse($user, $course);
    }

    private function staff(User $user, Course $course): Response
    {
        return $user->canMark($course) ? Response::allow() : $this->refuse($user, $course);
    }
}
