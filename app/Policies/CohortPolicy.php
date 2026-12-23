<?php

namespace App\Policies;

use App\Models\Cohort;
use App\Models\User;

/** Cohorts belong to the site, so its staff run them. */
class CohortPolicy
{
    public function viewAny(User $user): bool
    {
        return $user->managesSite();
    }

    public function create(User $user): bool
    {
        return $user->managesSite();
    }

    public function update(User $user, Cohort $cohort): bool
    {
        return $user->managesSite();
    }

    public function delete(User $user, Cohort $cohort): bool
    {
        return $user->managesSite();
    }
}
