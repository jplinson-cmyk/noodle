<?php

namespace App\Notifications\Messages;

use App\Messages\Conversations;
use App\Models\Message;
use App\Models\User;
use Carbon\CarbonInterface;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** Email only: on the site the message icon already shows it. Never quotes the message. */
class UnreadMessage extends Notification implements ShouldQueue
{
    use Queueable;

    private const WAIT_MINUTES = 10;

    public function __construct(public Message $message) {}

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['mail'] : [];
    }

    public function withDelay(User $notifiable, string $channel): CarbonInterface
    {
        return now()->addMinutes(self::WAIT_MINUTES);
    }

    /** Only while it is still unread and the first unread one, so ten messages in a row make one email. */
    public function shouldSend(User $notifiable): bool
    {
        if ($notifiable->suspended_at !== null) {
            return false;
        }

        $member = Conversations::of($notifiable)->whereKey($this->message->conversation_id)->first();

        return $member !== null && ! $member->is_muted
            && $this->message->id === Message::query()->keptBy($notifiable)
                ->where('messages.conversation_id', $this->message->conversation_id)
                ->where('messages.sender_id', '!=', $notifiable->id)
                ->where('messages.id', '>', $member->last_read_id ?? 0)
                ->min('messages.id');
    }

    public function databaseType(): string
    {
        return 'message.received';
    }

    public function toMail(User $notifiable): MailMessage
    {
        $title = __(':name sent you a message', ['name' => $this->message->sender->name]);

        return (new MailMessage)->subject($title)->line($title)
            ->action(__('Read the message'), route('messages.conversation', $this->message->conversation_id));
    }
}
