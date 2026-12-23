<?php

namespace App\Livewire\Notifications;

use App\Accounts\EnsureAccountReady;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Attributes\On;
use Livewire\Component;

/** The bell in the top bar and the short list it opens. */
#[On('notifications-read')]
class Bell extends Component
{
    use OpensNotifications;

    private const SHOWN = 10;

    /** Kept for the top bar, which passes it. The bell has one form now. */
    #[Locked]
    public bool $compact = true;

    /** The list is only read from the database once someone opens it. */
    #[Locked]
    public bool $opened = false;

    public function boot(): void
    {
        EnsureAccountReady::demandProof();
    }

    public function show(): void
    {
        $this->opened = true;
    }

    public function render(): View
    {
        return view('livewire.notifications.bell', [
            'unread' => Auth::user()->unreadNotifications()->count(),
            'notifications' => $this->opened ? Auth::user()->notifications()->limit(self::SHOWN)->get() : null,
        ]);
    }
}
