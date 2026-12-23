<?php

namespace App\Livewire\Home;

use App\Personal\DashboardLayout;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Component;

/** The first page after sign-in: blocks each person can add, move and remove. Every block reads only that person's own things. */
class Dashboard extends Component
{
    use ManagesBlocks;

    public function resetLayout(): void
    {
        DashboardLayout::clear(Auth::user());
        Flux::modal('reset-dashboard')->close();
        $this->dispatch('dashboard-changed');
    }

    protected function region(): string
    {
        return 'main';
    }

    public function render(): View
    {
        return view('livewire.home.dashboard', $this->regionData() + [
            'available' => DashboardLayout::available(Auth::user()),
        ])->title(__('Dashboard'))->layoutData(['canEdit' => true, 'blocks' => 'home.side-blocks']);
    }
}
