<?php

namespace App\Notifications\Assignments;

use App\Models\Activity;
use App\Models\User;

/** For markers. Names nobody, so it is safe when submissions are anonymous. */
class WorkReceived extends AssignmentNotice
{
    public function __construct(Activity $activity, public bool $late = false)
    {
        parent::__construct($activity);

        $this->afterCommit();
    }

    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null && $this->activity->course && $notifiable->canMark($this->activity->course);
    }

    public function databaseType(): string
    {
        return 'assignment.received';
    }

    protected function url(): string
    {
        return route('assignments.submissions', $this->activity);
    }

    protected function title(): string
    {
        return $this->late
            ? __('Late work was handed in for ":title"', ['title' => $this->activity->title])
            : __('Work was handed in for ":title"', ['title' => $this->activity->title]);
    }
}
