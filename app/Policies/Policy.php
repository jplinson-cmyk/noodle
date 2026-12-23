<?php

namespace App\Policies;

use App\Models\Activity;
use App\Models\Course;
use App\Models\User;
use Illuminate\Auth\Access\Response;
use Illuminate\Support\Facades\Gate;

abstract class Policy
{
    /** Refuse with a 404 when the person may not know the thing exists, otherwise a 403. */
    protected function refuse(User $user, Course|Activity|null $in): Response
    {
        $view = $this->inspect($user, 'view', $in);

        return $view->allowed() ? Response::deny() : $view;
    }

    /** Ask another policy. A deleted parent (null) is always a 404. */
    protected function inspect(User $user, string $ability, mixed $on): Response
    {
        return $on === null ? Response::denyAsNotFound() : Gate::forUser($user)->inspect($ability, $on);
    }
}
