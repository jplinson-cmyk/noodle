<?php

namespace App\Notifications\Forums;

use App\Models\Post;
use App\Models\User;
use App\Support\Markdown;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;
use Illuminate\Support\HtmlString;

/**
 * What every notice about a post shares. The one on the site names the topic but never quotes the text, so removed
 * words do not live on there. The email quotes the text as it is when the email goes out.
 */
abstract class ForumNotice extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public Post $post) {}

    abstract protected function title(): string;

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['database', 'mail'] : ['database'];
    }

    /** Checked when the job runs, so hiding, removing or moving things in the meantime counts. */
    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null && ! $this->post->trashed() && $notifiable->can('view', $this->post);
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        $activity = $this->post->discussion->activity;

        return [
            'title' => $this->title(),
            'body' => __(':name in :forum, :course', ['name' => $this->post->user->name, 'forum' => $activity->title, 'course' => $activity->course->title]),
            'url' => $this->url(),
            'sender_id' => $this->post->user_id,
            'course_id' => $activity->course_id,
        ];
    }

    public function toMail(User $notifiable): MailMessage
    {
        $activity = $this->post->discussion->activity;

        return (new MailMessage)
            ->subject("[{$activity->course->code}] {$activity->title}: {$this->post->heading()}")
            ->greeting($this->post->heading())
            ->line(__('By :name in :course', ['name' => $this->post->user->name, 'course' => $activity->course->title]))
            ->line(new HtmlString(Markdown::render($this->post->body)->toHtml()))
            ->action(__('Open the discussion'), $this->url())
            ->line($this->reason());
    }

    protected function reason(): string
    {
        return __('You get this because you follow this forum or discussion. Open it and turn off "Subscribed" to stop.');
    }

    private function url(): string
    {
        return route('forums.discussion', ['discussion' => $this->post->discussion_id, 'post' => $this->post->id]).'#post-'.$this->post->id;
    }
}
