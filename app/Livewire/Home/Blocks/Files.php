<?php

namespace App\Livewire\Home\Blocks;

use App\Personal\PrivateFiles;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Component;

class Files extends Component
{
    public function render(): View
    {
        return view('livewire.home.blocks.files', ['files' => PrivateFiles::of(Auth::user())->latest('id')->limit(10)->get()]);
    }
}
