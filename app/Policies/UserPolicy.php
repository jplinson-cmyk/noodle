<?php

namespace App\Policies;

use App\Enums\SiteRole;
use App\Models\User;
use Illuminate\Auth\Access\Response;

class UserPolicy
{
    public function viewAny(User $user): bool
    {
        return $user->managesSite();
    }

    /** Managers can create members only. */
    public function create(User $user, SiteRole $role): bool
    {
        return $user->isAdmin() || ($user->managesSite() && $role === SiteRole::Member);
    }

    public function view(User $user, User $person): bool
    {
        return $user->managesSite() || $user->is($person);
    }

    /** The profile page and picture: yourself, site staff, and people you may know about from a course with you. */
    public function viewProfile(User $user, User $person): Response
    {
        return $user->managesSite() || $user->is($person) || $user->coursesSharedWith($person)->isNotEmpty()
            ? Response::allow()
            : Response::denyAsNotFound();
    }

    public function update(User $user, User $person): bool
    {
        return $user->isAdmin() || $user->is($person);
    }

    public function changeRole(User $user, User $person): bool
    {
        return $this->controls($user, $person);
    }

    public function suspend(User $user, User $person): bool
    {
        return $this->controls($user, $person);
    }

    public function erase(User $user, User $person): bool
    {
        return $this->controls($user, $person);
    }

    /** Ask for a new password, or switch off two-step sign-in. For your own account there is the settings page, which asks for your password. */
    public function resetSignIn(User $user, User $person): bool
    {
        return $user->isAdmin() && ! $user->is($person);
    }

    /** Never yourself, and never the last admin who can still sign in. */
    private function controls(User $user, User $person): bool
    {
        return $user->isAdmin()
            && ! $user->is($person)
            && (! $person->isAdmin() || User::query()
                ->where('site_role', SiteRole::Admin)
                ->whereNull('suspended_at')
                ->whereNull('erased_at')
                ->whereKeyNot($person->getKey())
                ->exists());
    }
}
