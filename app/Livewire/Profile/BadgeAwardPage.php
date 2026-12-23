<?php

namespace App\Livewire\Profile;

use App\Badges\Badges;
use App\Models\BadgeAward;
use App\Settings\Settings;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** One badge someone holds. A private one is a 404 for everyone but its holder and the people who run the badge. */
class BadgeAwardPage extends Component
{
    #[Locked]
    public string $hash;

    public function mount(string $hash): void
    {
        $this->hash = $hash;
    }

    public function render(): View
    {
        $award = BadgeAward::where('hash', $this->hash)->with(['badge.image', 'badge.course', 'user'])->firstOrFail();
        abort_unless($award->is_public || $award->user_id === Auth::id() || Gate::allows('manage', $award->badge), 404);

        return view('livewire.profile.badge-award', [
            'award' => $award,
            'badge' => $award->badge,
            'issuer' => $award->badge->course?->title ?? Settings::get('site_name'),
            'criteria' => Badges::criteriaText($award->badge, Badges::activityTitles(collect([$award->badge]), Auth::user())),
        ])->title($award->badge->name);
    }
}
