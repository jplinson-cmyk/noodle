<?php

namespace App\Livewire\Admin\People;

use App\Accounts\SitePolicies;
use App\Models\SitePolicy;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Title;
use Livewire\Component;

#[Title('Policies')]
class PolicyList extends Component
{
    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    public function activate(int $id): void
    {
        $this->status($id, 'active');
    }

    public function deactivate(int $id): void
    {
        $this->status($id, 'inactive');
    }

    public function delete(int $id): void
    {
        SitePolicies::delete(SitePolicy::findOrFail($id));
        Flux::toast(variant: 'success', text: __('Policy deleted.'));
    }

    public function render(): View
    {
        return view('livewire.admin.people.policy-list', [
            'policies' => SitePolicy::orderBy('id')
                ->withCount('agreements')
                ->withCount(['agreements as agreed_count' => fn (Builder $q) => $q->whereColumn('policy_agreements.version', 'policies.version')])
                ->get(),
        ]);
    }

    private function status(int $id, string $status): void
    {
        SitePolicies::save(SitePolicy::findOrFail($id), ['status' => $status], false);
        Flux::toast(variant: 'success', text: __('Policy saved.'));
    }
}
