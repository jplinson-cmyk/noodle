<?php

namespace App\Notifications\People;

use App\Models\User;
use App\People\Accounts;
use App\Settings\Settings;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class Invitation extends Notification implements ShouldQueue
{
    use Queueable;

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return ['mail'];
    }

    // The link is made here, at send time, so it never sits in the queue table.
    public function toMail(User $notifiable): MailMessage
    {
        $site = Settings::get('site_name');

        return (new MailMessage)
            ->subject(__('Your account on :site', ['site' => $site]))
            ->greeting(__('Hello :name', ['name' => $notifiable->name]))
            ->line(__('An account has been made for you on :site. Choose a password to start using it.', ['site' => $site]))
            ->action(__('Choose a password'), Accounts::invitationUrl($notifiable))
            ->line(__('The link works once and stops working after :days days.', ['days' => Accounts::INVITATION_DAYS]));
    }
}
