<?php

namespace App\Policies;

use App\Forums\ForumKind;
use App\Groups\Groups;
use App\Models\Activity;
use App\Models\Discussion;
use App\Models\User;
use Illuminate\Auth\Access\Response;

class DiscussionPolicy extends Policy
{
    /** Outside its display dates or in another group, a discussion does not exist for a student. Its author still sees it. */
    public function view(User $user, Discussion $discussion): Response
    {
        if ($discussion->trashed()) {
            return Response::denyAsNotFound();
        }

        $activity = $this->inspect($user, 'view', $discussion->activity);

        if ($activity->denied()) {
            return $activity;
        }

        $groups = $discussion->group_id === null ? null : Groups::visibleTo($user, $discussion->activity);

        return ($groups === null || $groups->contains($discussion->group_id))
            && ($discussion->isShownNow() || $this->isStaff($user, $discussion) || $discussion->user_id === $user->getKey())
                ? $activity
                : Response::denyAsNotFound();
    }

    public function create(User $user, Activity $activity): Response
    {
        $forum = $activity->forum;
        $staff = $activity->course && $user->canMark($activity->course);

        if ($forum === null || (! $staff && (! $forum->students_can_start || $forum->type === ForumKind::QandA))) {
            return $this->refuse($user, $activity);
        }

        $allowed = $this->inspect($user, $staff ? 'view' : 'participate', $activity);

        if ($allowed->denied()) {
            return $allowed;
        }

        return match (true) {
            $forum->type === ForumKind::Single && $activity->discussions()->exists() => Response::deny(__('This forum has one discussion. Reply to it instead.')),
            $forum->type === ForumKind::EachUser && $activity->discussions()->where('user_id', $user->getKey())->exists() => Response::deny(__('You have already started your discussion here.')),
            ! $staff && Groups::mode($activity) !== 'none' && Groups::mine($user, $activity)->isEmpty() => Response::deny(__('You are not in a group, so you can read but not start a discussion.')),
            default => $allowed,
        };
    }

    public function reply(User $user, Discussion $discussion): Response
    {
        $view = $this->view($user, $discussion);

        if ($view->denied() || $this->isStaff($user, $discussion)) {
            return $view;
        }

        // In visible groups people read the other groups but write only in their own.
        $ownGroup = $discussion->group_id === null || Groups::mine($user, $discussion->activity)->contains($discussion->group_id);

        return $discussion->isLocked() || ! $ownGroup || $discussion->activity->forum?->isAnnouncements()
            ? Response::deny()
            : $this->inspect($user, 'participate', $discussion->activity);
    }

    /** Pin, lock, move and delete. */
    public function moderate(User $user, Discussion $discussion): Response
    {
        $view = $this->view($user, $discussion);

        return $view->denied() || $this->isStaff($user, $discussion) ? $view : Response::deny();
    }

    private function isStaff(User $user, Discussion $discussion): bool
    {
        return $discussion->activity?->course && $user->canMark($discussion->activity->course);
    }
}
