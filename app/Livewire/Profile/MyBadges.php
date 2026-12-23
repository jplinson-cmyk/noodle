<?php

namespace App\Livewire\Profile;

use App\Badges\Badges;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Title;
use Livewire\Component;
use Livewire\WithPagination;

/** Badges the signed-in person has, and which of them others may see. */
#[Title('My badges')]
class MyBadges extends Component
{
    use WithPagination;

    public string $search = '';

    public function updatedSearch(): void
    {
        $this->resetPage();
    }

    public function show(int $awardId, bool $public): void
    {
        Badges::heldBy(Auth::user())->findOrFail($awardId)->update(['is_public' => $public]);
    }

    public function render(): View
    {
        return view('livewire.profile.my-badges', [
            'awards' => Badges::heldBy(Auth::user())
                ->when($this->search !== '', fn ($awards) => $awards->whereHas('badge', fn ($badge) => $badge->whereLike('name', '%'.addcslashes($this->search, '%_\\').'%')))
                ->paginate(24),
        ]);
    }
}
