<?php

namespace App\Notifications\Messages;

use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class ContactRequested extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public User $from) {}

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
        return 'message.contact_request';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return ['title' => $this->title(), 'url' => route('messages.index', ['view' => 'requests']), 'sender_id' => $this->from->id];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)->subject($this->title())->line($this->title())
            ->action(__('Answer the request'), route('messages.index', ['view' => 'requests']));
    }

    private function title(): string
    {
        return __(':name wants to add you as a contact', ['name' => $this->from->name]);
    }
}
