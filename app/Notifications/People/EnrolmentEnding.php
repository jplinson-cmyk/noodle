<?php

namespace App\Notifications\People;

use App\Models\Enrolment;
use App\Models\User;
use App\Support\LocalTime;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** To the person whose time in a course runs out soon, and to their teachers. */
class EnrolmentEnding extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public Enrolment $enrolment) {}

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['database', 'mail'] : ['database'];
    }

    /** Checked when the job runs: not for people suspended meanwhile, nor when the enrolment was extended or ended. */
    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null && $this->enrolment->ends_at !== null && $this->enrolment->isCurrent();
    }

    public function databaseType(): string
    {
        return 'enrolment.ending';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return [
            'title' => $this->title($notifiable),
            'body' => $this->enrolment->course->title,
            'url' => $this->url($notifiable),
            'about_id' => $this->enrolment->user_id,
            'course_id' => $this->enrolment->course_id,
        ];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject($this->title($notifiable))
            ->line($this->title($notifiable))
            ->line(__('Course: :course', ['course' => $this->enrolment->course->title]))
            ->action(__('Open the course'), $this->url($notifiable));
    }

    private function title(User $notifiable): string
    {
        $date = LocalTime::display($this->enrolment->ends_at, $notifiable);

        return $notifiable->id === $this->enrolment->user_id
            ? __('Your access ends on :date', ['date' => $date])
            : __('Access for :name ends on :date', ['name' => $this->enrolment->user->name, 'date' => $date]);
    }

    private function url(User $notifiable): string
    {
        return route($notifiable->id === $this->enrolment->user_id ? 'courses.show' : 'courses.participants', $this->enrolment->course);
    }
}
