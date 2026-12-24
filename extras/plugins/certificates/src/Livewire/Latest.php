<?php

namespace Addons\Certificates\Livewire;

use Addons\Certificates\Models\Issued;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Component;

/** The dashboard block: the latest three certificates. */
class Latest extends Component
{
    public function render(): View
    {
        return view('certificates::livewire.latest', [
            'certificates' => Issued::where('user_id', Auth::id())->whereNull('withdrawn_at')
                ->orderByDesc('issued_at')->orderByDesc('id')->limit(3)->get(),
        ]);
    }
}
