<?php

namespace App\Notifications\Profile;

use App\Settings\Settings;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** Tells somebody that their password or two-step sign-in changed, so they find out when it was not them. */
class SignInChanged extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(private readonly string $what) {}

    /** @return list<string> */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(object $notifiable): MailMessage
    {
        $support = Settings::get('support_email');

        return (new MailMessage)
            ->subject($this->what)
            ->line(__('This is about your account on :site.', ['site' => Settings::get('site_name')]).' '.$this->what.'.')
            ->line(__('If you did this, there is nothing else to do.'))
            ->line($support
                ? __('If you did not do this, choose a new password at once with "Forgot your password?" and write to :email.', ['email' => $support])
                : __('If you did not do this, choose a new password at once with "Forgot your password?" and tell the people who run the site.'));
    }
}
