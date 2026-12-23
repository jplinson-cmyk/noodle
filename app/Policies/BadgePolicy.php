<?php

namespace App\Policies;

use App\Models\Badge;
use App\Models\Course;
use App\Models\User;
use Illuminate\Auth\Access\Response;

class BadgePolicy extends Policy
{
    /** A badge is made to be shown, so everyone signed in may see one that has left the draft stage. */
    public function view(User $user, Badge $badge): Response
    {
        return $badge->status !== 'draft' ? Response::allow() : $this->manage($user, $badge);
    }

    public function create(User $user, ?Course $course = null): Response
    {
        return ($course ? $user->canTeach($course) : $user->managesSite()) ? Response::allow() : Response::denyAsNotFound();
    }

    /** Edit, switch on and off, and give by hand. */
    public function manage(User $user, Badge $badge): Response
    {
        return $badge->course_id !== null && $badge->course === null
            ? Response::denyAsNotFound() // the course was deleted
            : $this->create($user, $badge->course);
    }
}
