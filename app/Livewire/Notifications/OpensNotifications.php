<?php

namespace App\Livewire\Notifications;

use Illuminate\Notifications\DatabaseNotification;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;

/** Every query starts from the signed-in person, so nobody can reach another person's notifications. */
trait OpensNotifications
{
    /** Mark one as read and go to what it is about. */
    public function open(string $id): void
    {
        $notification = $this->notification($id);
        $notification->markAsRead();
        $this->dispatch('notifications-read');

        $url = $notification->data['url'] ?? '';

        // Only pages of this site: never send someone elsewhere from stored data.
        if (Str::startsWith($url, url('/').'/') || preg_match('#^/(?![/\\\\])#', $url)) {
            $this->redirect($url, navigate: true);
        }
    }

    public function markAllRead(): void
    {
        Auth::user()->unreadNotifications()->update(['read_at' => now()]);
        $this->dispatch('notifications-read');
    }

    private function notification(string $id): DatabaseNotification
    {
        // PostgreSQL stops with an error at an id in another form.
        abort_unless(Str::isUuid($id), 404);

        return Auth::user()->notifications()->findOrFail($id);
    }
}
