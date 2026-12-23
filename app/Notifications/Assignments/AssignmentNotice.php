<?php

namespace App\Notifications\Assignments;

use App\Enums\Availability;
use App\Models\Activity;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * What the assignment notices share. Emails carry a link only, never a mark or feedback.
 */
abstract class AssignmentNotice extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public Activity $activity) {}

    abstract protected function title(): string;

    protected function url(): string
    {
        return route('activities.show', $this->activity);
    }

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['database', 'mail'] : ['database'];
    }

    /** Checked when the job runs, so a change made in the meantime counts. */
    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null
            && $this->activity->availability($notifiable) !== Availability::Hidden;
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return [
            'title' => $this->title(),
            'url' => $this->url(),
            'course_id' => $this->activity->course_id,
        ];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject($this->title())
            ->line($this->title())
            ->line(__('Course: :course', ['course' => $this->activity->course->title]))
            ->action(__('Open the assignment'), $this->url());
    }
}
