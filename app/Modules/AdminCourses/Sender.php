<?php

namespace App\Modules\AdminCourses;

use App\Settings\Settings;
use Illuminate\Mail\Events\MessageSending;
use Symfony\Component\Mime\Address;

/** Puts the sender name and the reply address from the settings on every email. The address itself comes from .env. */
final class Sender
{
    public static function apply(MessageSending $event): void
    {
        $message = $event->message;
        $from = $message->getFrom()[0] ?? null;

        if ($from?->getAddress() === config('mail.from.address')) {
            $message->from(new Address($from->getAddress(), self::name()));
        }

        if ($message->getReplyTo() === [] && ($reply = self::replyTo())) {
            $message->replyTo($reply);
        }
    }

    public static function name(): string
    {
        return Settings::get('mail_from_name') ?? Settings::get('site_name');
    }

    public static function replyTo(): ?string
    {
        return Settings::get('mail_reply_to') ?? Settings::get('support_email');
    }
}
