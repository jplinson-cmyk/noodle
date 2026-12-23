<?php

namespace App\Policies;

use App\Models\Activity;
use App\Models\User;
use App\Models\WikiComment;
use App\Models\WikiPage;
use App\Wiki\WikiSpaces;
use Illuminate\Auth\Access\Response;

class WikiPagePolicy extends Policy
{
    /** Someone else's wiki does not exist for a person who may not read it. */
    public function view(User $user, WikiPage $page): Response
    {
        $activity = $this->inspect($user, 'view', $page->activity);

        if ($activity->denied()) {
            return $activity;
        }

        return array_key_exists($page->space, WikiSpaces::readableBy($user, $page->activity))
            && (! $page->trashed() || $user->canMark($page->activity->course))
                ? Response::allow()
                : Response::denyAsNotFound();
    }

    public function create(User $user, Activity $activity, string $space): Response
    {
        $view = $this->inspect($user, 'view', $activity);

        if ($view->denied()) {
            return $view;
        }

        return match (true) {
            WikiSpaces::writableBy($user, $activity, $space) => Response::allow(),
            array_key_exists($space, WikiSpaces::readableBy($user, $activity)) => Response::deny(),
            default => Response::denyAsNotFound(),
        };
    }

    /** New versions, comments and files. */
    public function update(User $user, WikiPage $page): Response
    {
        $view = $page->trashed() ? Response::denyAsNotFound() : $this->view($user, $page);

        return $view->denied() || WikiSpaces::writableBy($user, $page->activity, $page->space) ? $view : Response::deny();
    }

    /** Remove and bring back pages, delete a version, take over from someone who is writing. */
    public function moderate(User $user, WikiPage $page): Response
    {
        $view = $this->view($user, $page);

        return $view->denied() || $user->canMark($page->activity->course) ? $view : Response::deny();
    }

    public function deleteComment(User $user, WikiPage $page, WikiComment $comment): Response
    {
        return $comment->user_id === $user->id ? $this->update($user, $page) : $this->moderate($user, $page);
    }
}
