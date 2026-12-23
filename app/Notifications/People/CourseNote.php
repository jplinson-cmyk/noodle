<?php

namespace App\Notifications\People;

use App\Models\Course;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** A short message from a teacher to people they picked in the participants list or a report. */
class CourseNote extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public Course $course, public User $from, public string $text) {}

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['database', 'mail'] : ['database'];
    }

    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null && $notifiable->erased_at === null;
    }

    public function databaseType(): string
    {
        return 'course.note';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return [
            'title' => __(':name: :course', ['name' => $this->from->name, 'course' => $this->course->title]),
            'body' => $this->text,
            'url' => route('courses.show', $this->course),
            'sender_id' => $this->from->id,
            'course_id' => $this->course->id,
        ];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject(__('Message about :course', ['course' => $this->course->title]))
            ->line(__(':name wrote:', ['name' => $this->from->name]))
            ->lines(preg_split('/\R+/u', trim($this->text)))
            ->action(__('Open the course'), route('courses.show', $this->course));
    }
}
