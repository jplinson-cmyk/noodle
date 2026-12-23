<?php

namespace App\Policies;

use App\Models\Backup;
use App\Models\User;
use Illuminate\Auth\Access\Response;

/** Making one follows CoursePolicy@update. A file with people's work in it is only for people who run the site. */
class BackupPolicy extends Policy
{
    public function viewAny(User $user): bool
    {
        return $user->managesSite();
    }

    public function view(User $user, Backup $backup): Response
    {
        return $user->managesSite() || ($backup->course && ! $backup->course->trashed() && ! $backup->hasPeople() && $user->canTeach($backup->course))
            ? Response::allow()
            : Response::denyAsNotFound();
    }

    public function delete(User $user, Backup $backup): Response
    {
        return $this->view($user, $backup);
    }
}
