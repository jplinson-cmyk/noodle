<?php

namespace App\Policies;

use App\Glossary\Entries;
use App\Models\Activity;
use App\Models\GlossaryEntry;
use App\Models\User;
use Illuminate\Auth\Access\Response;

class GlossaryEntryPolicy extends Policy
{
    /** An entry waiting for approval is known only to its author and to staff. */
    public function view(User $user, GlossaryEntry $entry): Response
    {
        $view = $this->inspect($user, 'view', $entry->activity);

        if ($view->denied()) {
            return $view;
        }

        return ! $entry->trashed() && ($entry->is_approved || $entry->user_id === $user->id || $this->isStaff($user, $entry))
            ? Response::allow()
            : Response::denyAsNotFound();
    }

    public function create(User $user, Activity $activity): Response
    {
        return $activity->course && $user->canMark($activity->course)
            ? $this->inspect($user, 'view', $activity)
            : $this->inspect($user, 'participate', $activity);
    }

    /** Also deleting. */
    public function update(User $user, GlossaryEntry $entry): Response
    {
        $view = $this->view($user, $entry);

        if ($view->denied() || $this->isStaff($user, $entry)) {
            return $view;
        }

        if ($entry->user_id !== $user->id) {
            return Response::deny();
        }

        $late = $entry->is_approved && ! $entry->activity->glossary->always_editable
            && $entry->created_at->lt(now()->subMinutes(Entries::EDIT_MINUTES));

        return $late ? Response::deny(__('The time to change this entry has passed.')) : $this->inspect($user, 'participate', $entry->activity);
    }

    public function approve(User $user, GlossaryEntry $entry): Response
    {
        $view = $this->view($user, $entry);

        return $view->denied() || $this->isStaff($user, $entry) ? $view : Response::deny();
    }

    public function comment(User $user, GlossaryEntry $entry): Response
    {
        $view = $this->view($user, $entry);

        if ($view->denied()) {
            return $view;
        }

        if (! $entry->activity->glossary->allows_comments) {
            return Response::deny(__('Comments are switched off.'));
        }

        return $this->isStaff($user, $entry) ? $view : $this->inspect($user, 'participate', $entry->activity);
    }

    private function isStaff(User $user, GlossaryEntry $entry): bool
    {
        return $entry->activity?->course && $user->canMark($entry->activity->course);
    }
}
