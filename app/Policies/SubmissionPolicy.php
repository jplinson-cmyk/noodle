<?php

namespace App\Policies;

use App\Assignments\Dates;
use App\Enums\SubmissionStatus;
use App\Groups\Groups;
use App\Models\Submission;
use App\Models\User;
use App\People\RoleSwitch;
use Illuminate\Auth\Access\Response;

class SubmissionPolicy extends Policy
{
    /** A draft is private to its writer until it is submitted. */
    public function view(User $user, Submission $submission): Response
    {
        $activity = $this->inspect($user, 'view', $submission->activity);

        if ($activity->denied()) {
            return $activity;
        }

        $marker = $user->canMark($submission->activity->course) && $submission->status !== SubmissionStatus::Draft
            && $this->reaches($user, $submission);

        return $marker || $this->owns($user, $submission) ? Response::allow() : Response::denyAsNotFound();
    }

    public function update(User $user, Submission $submission): Response
    {
        return $this->owns($user, $submission) && $submission->isEditable()
            ? $this->takesWork($user, $submission)
            : $this->refuse($user, $submission->activity);
    }

    public function submit(User $user, Submission $submission): Response
    {
        return $this->update($user, $submission);
    }

    /** Nobody marks themselves, or work outside the groups they may see. */
    public function mark(User $user, Submission $submission): Response
    {
        $course = $submission->activity?->course;

        return $course && $user->canMark($course) && $submission->user_id !== $user->getKey()
            && ! $this->owns($user, $submission) && $this->reaches($user, $submission)
            ? Response::allow()
            : $this->refuse($user, $submission->activity);
    }

    public function reopen(User $user, Submission $submission): Response
    {
        return $this->mark($user, $submission);
    }

    public function extend(User $user, Submission $submission): Response
    {
        return $this->mark($user, $submission);
    }

    private function owns(User $user, Submission $submission): bool
    {
        return $submission->isBy($user)
            && $submission->activity?->course
            && $user->learnsIn($submission->activity->course);
    }

    /** By this student's own dates: an override or an extension can differ from what the activity says. */
    private function takesWork(User $user, Submission $submission): Response
    {
        $view = $this->inspect($user, 'view', $submission->activity);

        if ($view->denied()) {
            return $view;
        }

        $course = $submission->activity->course;
        $dates = Dates::for($submission->activity, $user);

        // Nobody trying out the student role leaves work behind.
        return $course->hasEnded() || RoleSwitch::current($user, $course) !== null || $dates->notOpenYet() || $dates->closed()
            ? Response::deny(__('This is closed for new work.'))
            : Response::allow();
    }

    private function reaches(User $user, Submission $submission): bool
    {
        return $submission->group_id === null
            ? Groups::reaches($user, $submission->user, $submission->activity)
            : Groups::visibleTo($user, $submission->activity)?->contains($submission->group_id) ?? true;
    }
}
