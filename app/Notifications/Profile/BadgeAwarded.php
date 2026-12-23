<?php

namespace App\Notifications\Profile;

use App\Models\BadgeAward;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class BadgeAwarded extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public BadgeAward $award) {}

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
        return 'badge.awarded';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return ['title' => $this->title(), 'url' => route('badges.show', $this->award->hash), 'course_id' => $this->award->badge->course_id];
    }

    public function toMail(User $notifiable): MailMessage
    {
        $badge = $this->award->badge;

        return (new MailMessage)
            ->subject($badge->message_subject ?: $this->title())
            ->line($badge->message_body ?: $this->title())
            ->action(__('See your badge'), route('badges.show', $this->award->hash));
    }

    private function title(): string
    {
        return __('You earned the badge ":name"', ['name' => $this->award->badge->name]);
    }
}
