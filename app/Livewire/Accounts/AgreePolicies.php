<?php

namespace App\Livewire\Accounts;

use App\Accounts\SitePolicies;
use App\Livewire\Actions\Logout;
use App\Models\SitePolicy;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** The policies this person has not agreed to yet. */
#[Title('Policies')]
class AgreePolicies extends Component
{
    /** @var array<int|string, bool> policy id => ticked */
    public array $agreed = [];

    /** @var array<int, int> policy id => the version on screen */
    #[Locked]
    public array $versions = [];

    public function mount(): void
    {
        $this->versions = SitePolicies::pending(Auth::user())->pluck('version', 'id')->all();
    }

    public function save(): void
    {
        $this->resetErrorBag();
        $pending = SitePolicies::pending(Auth::user());

        // Somebody changed a text while it was being read, so what was on screen is not what would be agreed to.
        if ($pending->pluck('version', 'id')->all() != $this->versions) {
            $this->mount();
            $this->agreed = [];

            throw ValidationException::withMessages(['agreed' => __('A policy has just changed. Please read it again.')]);
        }

        $ticked = $pending->filter(fn (SitePolicy $policy) => ($this->agreed[$policy->id] ?? false) === true);

        if ($pending->where('optional', false)->diff($ticked)->isNotEmpty()) {
            throw ValidationException::withMessages(['agreed' => __('Tick every policy that is not optional.')]);
        }

        SitePolicies::agree(Auth::user(), $ticked);
        $this->redirectIntended(route('dashboard'));
    }

    public function decline(Logout $logout): void
    {
        $logout();
        $this->redirectRoute('login');
    }

    public function render(): View
    {
        return view('livewire.accounts.agree-policies', ['policies' => SitePolicies::pending(Auth::user())]);
    }
}
