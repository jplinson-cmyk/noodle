<?php

namespace App\Livewire\Admin\People;

use App\Models\SitePolicy;
use App\Models\User;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

/** Who agreed to a policy, and when. */
class PolicyAgreements extends Component
{
    use WithPagination;

    #[Locked]
    public SitePolicy $policy;

    #[Url(as: 'q', except: '')]
    public string $search = '';

    /** agreed or missing */
    #[Url(except: 'agreed')]
    public string $show = 'agreed';

    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    public function updated(): void
    {
        $this->resetPage();
    }

    public function render(): View
    {
        $like = '%'.trim($this->search).'%';
        $matching = fn (Builder $q) => $q->where(fn (Builder $q) => $q->whereLike('name', $like)->orWhereLike('email', $like));
        $missing = $this->show === 'missing';

        return view('livewire.admin.people.policy-agreements', [
            'missing' => $missing,
            'rows' => $missing
                ? $matching(User::whereNull('erased_at')->whereNull('suspended_at'))
                    ->whereNotIn('id', $this->policy->agreements()->where('version', $this->policy->version)->select('user_id'))
                    ->orderBy('name')->orderBy('id')
                    ->paginate(50)
                : $this->policy->agreements()->with('user')
                    ->whereHas('user', $matching)
                    ->latest('agreed_at')->latest('id')
                    ->paginate(50),
        ])->title(__('Agreements'));
    }
}
