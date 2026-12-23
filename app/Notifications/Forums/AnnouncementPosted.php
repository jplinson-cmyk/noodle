<?php

namespace App\Notifications\Forums;

use App\Models\Discussion;
use App\Models\User;
use Carbon\CarbonInterface;

/** Goes to everyone in the course at once, also to people who chose a daily summary. */
class AnnouncementPosted extends ForumNotice
{
    public function __construct(Discussion $discussion)
    {
        parent::__construct($discussion->openingPost()->firstOrFail());
    }

    /** Only one that is planned for later waits. */
    public function withDelay(User $notifiable, string $channel): ?CarbonInterface
    {
        return $this->post->discussion->display_from;
    }

    public function databaseType(): string
    {
        return 'forum.announcement';
    }

    protected function title(): string
    {
        return __('New announcement: :title', ['title' => $this->post->discussion->title]);
    }

    protected function reason(): string
    {
        return __('Everyone in the course gets its announcements.');
    }
}
