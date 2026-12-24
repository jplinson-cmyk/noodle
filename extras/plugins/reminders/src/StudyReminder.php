<?php

namespace Addons\Reminders;

use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;
use Illuminate\Support\HtmlString;

/** The message itself. It holds the finished text of one student, and leads straight to the activity or the course. */
class StudyReminder extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public string $subject, public string $text, public int $courseId, public ?int $activityId = null) {}

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['database', 'mail'] : ['database'];
    }

    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null;
    }

    public function databaseType(): string
    {
        return 'reminders.study';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return ['title' => $this->subject, 'body' => $this->text, 'url' => $this->url(), 'course_id' => $this->courseId];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject($this->subject)
            ->lines(array_map(self::plain(...), preg_split('/\R+/u', trim($this->text))))
            ->action($this->activityId === null ? __('Open the course') : __('Open the activity'), $this->url());
    }

    /** The mail is Markdown, so a teacher's text or a student's name must not turn into bold, code or a link. */
    private static function plain(string $line): HtmlString
    {
        return new HtmlString(preg_replace('/[\\\\`*_{}\[\]()#+\-.!|~]/', '\\\\$0', e(trim($line))));
    }

    private function url(): string
    {
        return $this->activityId === null ? route('courses.show', $this->courseId) : route('activities.show', $this->activityId);
    }
}
