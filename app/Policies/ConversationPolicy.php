<?php

namespace App\Policies;

use App\Messages\Conversations;
use App\Messages\People;
use App\Models\Conversation;
use App\Models\User;
use Illuminate\Auth\Access\Response;

/** Members only. A site role gives nothing here, on purpose: administrators cannot read other people's messages. */
class ConversationPolicy
{
    public function view(User $user, Conversation $conversation): Response
    {
        return Conversations::enabled() && Conversations::of($user)->whereKey($conversation->getKey())->exists()
            ? Response::allow()
            : Response::denyAsNotFound();
    }

    /** The answer never says that the other person blocked them. */
    public function send(User $user, Conversation $conversation): Response
    {
        $view = $this->view($user, $conversation);

        if ($view->denied() || $conversation->type !== 'private') {
            return $view;
        }

        $other = Conversations::otherIn($conversation, $user);

        return $other instanceof User && ! People::hasBlocked($user, $other) && People::mayWrite($user, $other)
            ? $view
            : Response::deny(__('You cannot send messages to this person.'));
    }
}
