<?php

namespace App\Livewire\Forums;

use App\Forums\Digests;
use App\Support\Preferences;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('Forum preferences')]
class ForumPreferences extends Component
{
    public string $digest = 'none';

    public bool $subscribe = true;

    public bool $track = true;

    public function mount(): void
    {
        $user = Auth::user();
        $this->digest = Preferences::get($user, 'forum_digest', 'none');
        $this->subscribe = (bool) Preferences::get($user, 'forum_auto_subscribe', true);
        $this->track = (bool) Preferences::get($user, 'forum_track_read', true);
    }

    public function save(): void
    {
        $this->validate([
            'digest' => ['required', Rule::in(Digests::CHOICES)],
            'subscribe' => ['boolean'],
            'track' => ['boolean'],
        ]);

        $user = Auth::user();
        Preferences::set($user, 'forum_digest', $this->digest);
        Preferences::set($user, 'forum_auto_subscribe', $this->subscribe);
        Preferences::set($user, 'forum_track_read', $this->track);
        Flux::toast(variant: 'success', text: __('Changes saved'));
    }

    public function render(): View
    {
        return view('livewire.forums.forum-preferences');
    }
}
