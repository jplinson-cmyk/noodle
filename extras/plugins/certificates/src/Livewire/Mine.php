<?php

namespace Addons\Certificates\Livewire;

use Addons\Certificates\Models\Issued;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Component;
use Livewire\WithPagination;

/** Everything the signed-in person received, also in courses they have left. */
class Mine extends Component
{
    use WithPagination;

    public function render(): View
    {
        return view('certificates::livewire.mine', [
            'rows' => Issued::where('user_id', Auth::id())->orderByDesc('issued_at')->orderByDesc('id')->paginate(25),
        ])->title(__('My certificates'));
    }
}
