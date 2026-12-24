<?php

namespace Addons\Certificates;

use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** For a certificate that was made by itself. It holds plain values, because the plugin can be off when it is sent or read. */
class CertificateReady extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public string $course, public string $url, public int $courseId) {}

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
        return 'certificates.issued';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return ['title' => $this->title(), 'url' => $this->url, 'course_id' => $this->courseId];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject($this->title())
            ->line(__('You have finished the course ":course". Your certificate is ready to print or to save as a PDF.', ['course' => $this->course]))
            ->action(__('Open your certificate'), $this->url);
    }

    private function title(): string
    {
        return __('Your certificate for ":course" is ready', ['course' => $this->course]);
    }
}
