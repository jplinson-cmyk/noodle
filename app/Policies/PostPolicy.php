<?php

namespace App\Policies;

use App\Forums\Discussions;
use App\Forums\Ratings;
use App\Models\Post;
use App\Models\User;
use Illuminate\Auth\Access\Response;

class PostPolicy extends Policy
{
    /** The rules for one post read on its own, such as its files. Post::readableBy() applies the same ones to a list. */
    public function view(User $user, Post $post): Response
    {
        $discussion = $this->inspect($user, 'view', $post->discussion);

        if ($discussion->denied() || $this->isStaff($user, $post)) {
            return $discussion;
        }

        $own = $post->user_id === $user->getKey();

        return $post->trashed()
            || ($post->private_to_user_id !== null && ! $own && $post->private_to_user_id !== $user->getKey())
            || ($post->parent_id !== null && ! $own && $post->private_to_user_id === null && ! Discussions::mayReadReplies($post->discussion, $user))
                ? Response::denyAsNotFound()
                : $discussion;
    }

    /** A private reply ends there: nobody replies to it. */
    public function reply(User $user, Post $post): Response
    {
        return $post->trashed() || $post->private_to_user_id !== null
            ? $this->refuse($user, $post->discussion?->activity)
            : $this->inspect($user, 'reply', $post->discussion);
    }

    /** The author for a short time after posting, and staff always. The page says when someone else made a change. */
    public function update(User $user, Post $post): Response
    {
        if ($post->trashed() || $post->discussion === null) {
            return $this->refuse($user, $post->discussion?->activity);
        }

        if ($this->isStaff($user, $post)) {
            return $this->inspect($user, 'moderate', $post->discussion);
        }

        return $post->user_id === $user->getKey() && $post->created_at->gt(now()->subMinutes(Discussions::editMinutes()))
            ? $this->inspect($user, 'reply', $post->discussion)
            : $this->refuse($user, $post->discussion->activity);
    }

    /** The opening post goes only with its discussion. */
    public function delete(User $user, Post $post): Response
    {
        return $post->parent_id === null
            ? $this->refuse($user, $post->discussion?->activity)
            : $this->update($user, $post);
    }

    /** Give a mark to one post. */
    public function rate(User $user, Post $post): Response
    {
        return Ratings::isOpen($post, $user) ? $this->inspect($user, 'view', $post->discussion) : $this->refuse($user, $post->discussion?->activity);
    }

    private function isStaff(User $user, Post $post): bool
    {
        return $post->discussion?->activity?->course && $user->canMark($post->discussion->activity->course);
    }
}
