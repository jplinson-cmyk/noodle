<?php

namespace App\Notifications\Profile;

use App\Settings\Settings;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** Goes to the old address, so its owner finds out when somebody else made the change. It does not say what the new address is. */
class EmailChanged extends Notification implements ShouldQueue
{
    use Queueable;

    /** @return list<string> */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(object $notifiable): MailMessage
    {
        $support = Settings::get('support_email');

        return (new MailMessage)
            ->subject(__('Your email address was changed'))
            ->line(__('The email address of your account on :site was changed. Messages no longer come to this address.', ['site' => Settings::get('site_name')]))
            ->line($support
                ? __('If you did not do this, write to :email at once.', ['email' => $support])
                : __('If you did not do this, tell the people who run the site at once.'));
    }
}
