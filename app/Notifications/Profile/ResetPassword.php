<?php

namespace App\Notifications\Profile;

use Illuminate\Auth\Notifications\ResetPassword as Notification;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeEncrypted;
use Illuminate\Contracts\Queue\ShouldQueue;

/** Laravel's own email, but on the queue. Encrypted there, because the link in it opens the account. */
class ResetPassword extends Notification implements ShouldBeEncrypted, ShouldQueue
{
    use Queueable;
}
