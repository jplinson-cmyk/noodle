<?php

namespace App\Livewire\Admin\Site;

use App\Settings\SecurityChecks;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('Security checks')]
class SecurityReport extends Component
{
    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    public function render(): View
    {
        return view('livewire.admin.site.security-report', ['checks' => SecurityChecks::all()]);
    }
}
