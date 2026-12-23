<?php

namespace App\Livewire\Messages;

use App\Messages\Conversations;
use App\Messages\People;
use App\Support\Preferences;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('Message preferences')]
class MessagePreferences extends Component
{
    public string $privacy = 'courses';

    public bool $enter = true;

    public function mount(): void
    {
        abort_unless(Conversations::enabled(), 404);

        $this->privacy = Preferences::get(Auth::user(), 'message_privacy', 'courses');
        $this->enter = (bool) Preferences::get(Auth::user(), 'message_enter_to_send', true);
    }

    public function save(): void
    {
        $this->validate(['privacy' => ['required', Rule::in(People::PRIVACY)], 'enter' => ['boolean']]);

        Preferences::set(Auth::user(), 'message_privacy', $this->privacy);
        Preferences::set(Auth::user(), 'message_enter_to_send', $this->enter);
        Flux::toast(variant: 'success', text: __('Changes saved'));
    }

    public function unblock(int $userId): void
    {
        People::unblock(Auth::user(), People::blocked(Auth::user())->findOrFail($userId));
    }

    public function render(): View
    {
        return view('livewire.messages.message-preferences', ['blocked' => People::blocked(Auth::user())->get()]);
    }
}
