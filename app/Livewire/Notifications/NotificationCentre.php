<?php

namespace App\Livewire\Notifications;

use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

#[Title('Notifications')]
class NotificationCentre extends Component
{
    use OpensNotifications, WithPagination;

    /** all or unread */
    #[Url(except: 'all')]
    public string $filter = 'all';

    public function updatedFilter(): void
    {
        $this->resetPage();
    }

    public function markRead(string $id): void
    {
        $this->notification($id)->markAsRead();
        $this->dispatch('notifications-read');
    }

    public function removeNotification(string $id): void
    {
        $this->notification($id)->delete();
        $this->dispatch('notifications-read');
    }

    public function render(): View
    {
        return view('livewire.notifications.notification-centre', [
            'notifications' => Auth::user()->notifications()->when($this->filter === 'unread', fn ($query) => $query->whereNull('read_at'))->latest('id')->paginate(20),
            'hasUnread' => Auth::user()->unreadNotifications()->exists(),
        ]);
    }
}
