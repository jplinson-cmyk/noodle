<?php

namespace App\Livewire\Home;

use Illuminate\Contracts\View\View;
use Livewire\Component;

/** The block drawer at the right of the dashboard. */
class SideBlocks extends Component
{
    use ManagesBlocks;

    protected function region(): string
    {
        return 'side';
    }

    public function render(): View
    {
        return view('livewire.home.side-blocks', $this->regionData());
    }
}
