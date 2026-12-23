<?php

namespace App\Notifications\Accounts;

use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** A message from the site's staff to people chosen on the list of users. Plain text. */
class SiteMessage extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public string $subject, public string $text) {}

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return ['database', 'mail'];
    }

    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null && $notifiable->erased_at === null;
    }

    public function databaseType(): string
    {
        return 'account.message';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return ['title' => $this->subject, 'body' => $this->text, 'url' => route('notifications.index')];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)->subject($this->subject)->lines(preg_split('/\R+/u', trim($this->text)));
    }
}
