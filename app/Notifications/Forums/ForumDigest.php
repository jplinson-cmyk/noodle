<?php

namespace App\Notifications\Forums;

use App\Models\Post;
use App\Models\User;
use App\Support\Markdown;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;
use Illuminate\Support\Collection;
use Illuminate\Support\HtmlString;

/** One email a day with the posts of the forums a person follows. */
class ForumDigest extends Notification implements ShouldQueue
{
    use Queueable;

    /** @param  Collection<int, Post>  $posts  that this person may read */
    public function __construct(public Collection $posts, public bool $full) {}

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return ['mail'];
    }

    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null && $notifiable->email_notifications;
    }

    public function databaseType(): string
    {
        return 'forum.digest';
    }

    public function toMail(User $notifiable): MailMessage
    {
        $mail = (new MailMessage)->subject(trans_choice('Forum summary: :count new post|Forum summary: :count new posts', $this->posts->count()))
            ->greeting(__('New in your forums'));

        foreach ($this->posts->groupBy(fn (Post $post) => $post->discussion->activity->course->title.' / '.$post->discussion->activity->title) as $forum => $posts) {
            $mail->line(new HtmlString('<strong>'.$this->plain($forum).'</strong>'));

            foreach ($posts as $post) {
                $url = route('forums.discussion', ['discussion' => $post->discussion_id, 'post' => $post->id]).'#post-'.$post->id;
                $mail->line(new HtmlString('<a href="'.e($url).'">'.$this->plain($post->heading()).'</a>, '.$this->plain($post->user->name)));

                if ($this->full) {
                    $mail->line(new HtmlString(Markdown::render($post->body)->toHtml()));
                }
            }
        }

        return $mail->line(__('Change how often you get this under Preferences, Forum preferences.'));
    }

    /** The email itself is Markdown, so a title must not be able to make a link of its own. */
    private function plain(string $text): string
    {
        return str_replace(['[', '*', '_', '`'], ['\[', '\*', '\_', '\`'], e($text));
    }
}
