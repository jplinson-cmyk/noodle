<?php

namespace App\Notifications\Courses;

use App\Enums\CourseRole;
use App\Models\Course;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class AddedToCourse extends Notification implements ShouldQueue
{
    use Queueable;

    public const TYPE = 'course.added';

    /** @param  string|null  $text  a welcome message written by the teacher, plain text */
    public function __construct(public Course $course, public ?string $text = null) {}

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['database', 'mail'] : ['database'];
    }

    /** Checked when the job runs, so nobody suspended or removed in the meantime is told. */
    public function shouldSend(User $notifiable): bool
    {
        $role = $notifiable->roleIn($this->course);

        return $notifiable->suspended_at === null && $role !== null && ! $this->course->trashed()
            && ($this->course->is_published || $role !== CourseRole::Student);
    }

    public function databaseType(): string
    {
        return self::TYPE;
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return [
            'title' => __('You now have access to :course', ['course' => $this->course->title]),
            ...($this->text === null ? [] : ['body' => $this->text]),
            'url' => $this->url($notifiable),
            'course_id' => $this->course->id,
        ];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject(__('You now have access to :course', ['course' => $this->course->title]))
            ->lines($this->text === null
                ? [__('You have been added to the course ":course".', ['course' => $this->course->title])]
                : preg_split('/\R+/u', trim($this->text)))
            ->action(__('Open the course'), $this->url($notifiable));
    }

    private function url(User $notifiable): string
    {
        // Before a course starts its page is closed to students, so point at the card with the start date.
        return $notifiable->can('view', $this->course) ? route('courses.show', $this->course) : route('courses.index');
    }
}
