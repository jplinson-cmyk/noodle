<?php

namespace App\Notifications\Accounts;

use App\Accounts\DataRequests;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** The copy of somebody's personal data can be downloaded. */
class DataReady extends Notification implements ShouldQueue
{
    use Queueable;

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return ['database', 'mail'];
    }

    public function databaseType(): string
    {
        return 'account.data_ready';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return ['title' => __('The copy of your data is ready'), 'url' => route('account.data')];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject(__('The copy of your data is ready'))
            ->line(__('You asked for a copy of your personal data. You can download it for :days days.', ['days' => DataRequests::DAYS]))
            ->action(__('Open your data'), route('account.data'));
    }
}
