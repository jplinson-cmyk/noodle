<?php

namespace App\Livewire\Home\Blocks;

use Illuminate\Contracts\View\View;
use Livewire\Attributes\Locked;
use Livewire\Component;

/** A note to yourself. The dashboard passes the stored text in. */
class Text extends Component
{
    /** @var array{title?: string, body?: string} */
    #[Locked]
    public array $config = [];

    public function render(): View
    {
        return view('livewire.home.blocks.text');
    }
}
