<?php

namespace Addons\Appointments;

use Addons\Appointments\Models\Slot;
use App\Models\User;
use App\Support\LocalTime;
use Carbon\CarbonInterface;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/** Everything people hear about an appointment. It holds no names, because a notice outlives an erased account. */
class Notice extends Notification implements ShouldQueue
{
    use Queueable;

    public string $activity;

    public int $courseId;

    public string $url;

    public CarbonInterface $startsAt;

    public ?string $place;

    /**
     * @param  'moved'|'changed'|'cancelled'|'booked'|'hosting'  $kind  the last two are reminders: for the student and for staff
     * @param  ?CarbonInterface  $before  when it was before it moved
     */
    public function __construct(public string $kind, Slot $slot, public ?CarbonInterface $before = null)
    {
        $this->activity = $slot->activity->title;
        $this->courseId = $slot->activity->course_id;
        $this->url = route($kind === 'hosting' ? 'appointments.list' : 'activities.show', $slot->activity_id);
        $this->startsAt = $slot->starts_at;
        $this->place = $slot->place;
    }

    /** @return list<string> */
    public function via(User $notifiable): array
    {
        return $notifiable->email_notifications ? ['database', 'mail'] : ['database'];
    }

    public function shouldSend(User $notifiable): bool
    {
        return $notifiable->suspended_at === null;
    }

    public function databaseType(): string
    {
        return in_array($this->kind, ['booked', 'hosting'], true) ? 'appointments.reminder' : 'appointments.changed';
    }

    /** @return array<string, mixed> */
    public function toArray(User $notifiable): array
    {
        return ['title' => $this->title($notifiable), 'url' => $this->url, 'course_id' => $this->courseId];
    }

    public function toMail(User $notifiable): MailMessage
    {
        $mail = (new MailMessage)->subject($this->title($notifiable))->line($this->title($notifiable));

        if ($this->kind === 'moved') {
            $mail->line(__('It was :time before.', ['time' => LocalTime::display($this->before, $notifiable)]));
        }

        if ($this->place !== null && ! in_array($this->kind, ['cancelled', 'hosting'], true)) {
            $mail->line(__('Where: :place', ['place' => $this->place]));
        }

        return $mail->action(match ($this->kind) {
            'cancelled' => __('Choose another time'),
            'hosting' => __('See who comes'),
            default => __('See your appointment'),
        }, $this->url);
    }

    private function title(User $reader): string
    {
        $words = ['activity' => $this->activity, 'time' => LocalTime::display($this->startsAt, $reader)];

        return match ($this->kind) {
            'moved' => __('Your appointment for :activity is now at :time', $words),
            'changed' => __('The details of your appointment for :activity at :time have changed', $words),
            'cancelled' => __('Your appointment for :activity at :time was cancelled', $words),
            'hosting' => __('People are coming to you for :activity, first at :time', $words),
            default => __('Reminder: your appointment for :activity is at :time', $words),
        };
    }
}
