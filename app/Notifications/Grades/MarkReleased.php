<?php

namespace App\Notifications\Grades;

use App\Enums\Availability;
use App\Models\GradeItem;
use App\Models\User;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** Says that a mark is ready, never what it is. */
class MarkReleased extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public GradeItem $item)
    {
        $this->afterCommit();
    }

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['database', 'mail'] : ['database'];
    }

    /**
     * Checked when the job runs, so a mark hidden again or a person suspended in the meantime counts.
     * A 0 given in bulk only stands for "nothing marked yet", so that is no news either.
     */
    public function shouldSend(User $notifiable): bool
    {
        $activity = $this->item->activity;

        return $this->item->is_visible
            && ! $this->item->trashed()
            && ($activity?->assignment->notify_students ?? true)
            && ! $this->item->grades()->where('user_id', $notifiable->id)
                ->where(fn (Builder $q) => $q->where('is_hidden', true)->orWhere(fn (Builder $zero) => $zero->where('is_filler', true)->where('points', 0)))->exists()
            && $notifiable->suspended_at === null
            && $notifiable->erased_at === null
            && $notifiable->learnsIn($this->item->course)
            && $this->item->course->is_published
            && ($this->item->activity_id === null || ($activity && $activity->availability($notifiable) !== Availability::Hidden));
    }

    public function databaseType(): string
    {
        return 'grade.released';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return [
            'title' => $this->title(),
            'body' => $this->item->course->title,
            'url' => $this->url(),
            'course_id' => $this->item->course_id,
        ];
    }

    public function toMail(User $notifiable): MailMessage
    {
        return (new MailMessage)
            ->subject($this->title())
            ->line($this->title())
            ->line(__('Course: :course', ['course' => $this->item->course->title]))
            ->action(__('See my grades'), $this->url());
    }

    /** Without a gradebook for students the link goes to the activity, or else the course. */
    private function url(): string
    {
        return match (true) {
            $this->item->course->show_grades => route('grades.mine', $this->item->course),
            $this->item->activity_id !== null => route('activities.show', $this->item->activity_id),
            default => route('courses.show', $this->item->course),
        };
    }

    private function title(): string
    {
        return __('Your mark for ":title" is ready', ['title' => $this->item->displayTitle()]);
    }
}
