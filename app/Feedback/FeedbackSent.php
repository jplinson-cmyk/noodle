<?php

namespace App\Feedback;

use App\Models\Activity;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** Tells teachers that someone answered. It has no name when the survey is anonymous. */
class FeedbackSent extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public Activity $activity, public ?User $author) {}

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['database', 'mail'] : ['database'];
    }

    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null && $notifiable->can('view', $this->activity);
    }

    public function databaseType(): string
    {
        return 'feedback.sent';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return [
            'title' => $this->title(),
            'url' => route('feedback.responses', $this->activity),
            'course_id' => $this->activity->course_id,
        ];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject($this->title())
            ->line($this->title())
            ->line(__('Course: :course', ['course' => $this->activity->course->title]))
            ->action(__('Open the responses'), route('feedback.responses', $this->activity));
    }

    private function title(): string
    {
        return $this->author
            ? __(':name answered ":title"', ['name' => $this->author->name, 'title' => $this->activity->title])
            : __('Someone answered ":title"', ['title' => $this->activity->title]);
    }
}
