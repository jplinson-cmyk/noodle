<?php

namespace App\Livewire\Home\Blocks;

use App\Badges\Badges as Service;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Component;

class Badges extends Component
{
    public function render(): View
    {
        return view('livewire.home.blocks.badges', ['awards' => Service::heldBy(Auth::user())->limit(10)->get()]);
    }
}
