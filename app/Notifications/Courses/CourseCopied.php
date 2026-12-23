<?php

namespace App\Notifications\Courses;

use App\Models\Course;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class CourseCopied extends Notification implements ShouldQueue
{
    use Queueable;

    public const TYPE = 'course.copied';

    public function __construct(public Course $course) {}

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['database', 'mail'] : ['database'];
    }

    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null && ! $this->course->trashed() && $notifiable->can('view', $this->course);
    }

    public function databaseType(): string
    {
        return self::TYPE;
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return ['title' => $this->title(), 'url' => route('courses.show', $this->course), 'course_id' => $this->course->id];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject($this->title())
            ->line(__('Check the dates of its activities before students see it. They are the same as in the original.'))
            ->action(__('Open the course'), route('courses.show', $this->course));
    }

    private function title(): string
    {
        return __('The copy :course is ready', ['course' => $this->course->title]);
    }
}
