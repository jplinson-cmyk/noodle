<?php

namespace App\Livewire\Messages;

use App\Messages\Conversations;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Attributes\On;
use Livewire\Component;

/** The speech bubble in the top bar, its count, and the drawer it opens. */
#[On('messages-changed')]
class Icon extends Component
{
    /** Nothing of the drawer is read from the database before someone opens it. */
    #[Locked]
    public bool $opened = false;

    public function show(): void
    {
        $this->opened = true;
    }

    public function render(): View
    {
        $enabled = Conversations::enabled();

        return view('livewire.messages.icon', [
            'enabled' => $enabled,
            'unread' => $enabled ? Conversations::unreadCount(Auth::user()) : 0,
        ]);
    }
}
