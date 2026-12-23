<?php

namespace App\Notifications\Forums;

use App\Forums\Discussions;
use App\Models\Post;
use App\Models\User;
use App\Support\Preferences;
use Carbon\CarbonInterface;

/** A new discussion or reply, for people who follow the forum or the discussion, or the one person a private reply is for. */
class PostPublished extends ForumNotice
{
    public function __construct(Post $post, public bool $mailNow = false)
    {
        parent::__construct($post);
    }

    /** People with a daily summary get the post in there instead. A private reply is never part of a summary. */
    public function via(User $notifiable): array
    {
        return Preferences::get($notifiable, 'forum_digest', 'none') === 'none' || $this->post->private_to_user_id !== null
            ? parent::via($notifiable)
            : ['database'];
    }

    /** The email waits until the author can no longer change the post. */
    public function withDelay(User $notifiable, string $channel): ?CarbonInterface
    {
        $from = $this->post->discussion->display_from;
        $edited = $channel === 'mail' && ! $this->mailNow ? $this->post->created_at->addMinutes(Discussions::editMinutes()) : null;

        return $from && $edited ? $from->max($edited) : ($from ?? $edited);
    }

    public function databaseType(): string
    {
        return 'forum.post';
    }

    protected function title(): string
    {
        $title = ['title' => $this->post->discussion->title];

        return match (true) {
            $this->post->private_to_user_id !== null => __('Private reply to you in ":title"', $title),
            $this->post->parent_id === null => __('New discussion: ":title"', $title),
            default => __('New reply in ":title"', $title),
        };
    }
}
