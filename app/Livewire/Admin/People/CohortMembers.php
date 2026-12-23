<?php

namespace App\Livewire\Admin\People;

use App\Accounts\Cohorts;
use App\Models\Cohort;
use App\Models\User;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Gate;
use Livewire\Attributes\Locked;
use Livewire\Component;
use Livewire\WithPagination;

/** Two lists side by side: who is in the cohort and who could be. */
class CohortMembers extends Component
{
    use WithPagination;

    #[Locked]
    public Cohort $cohort;

    public string $searchIn = '';

    public string $searchOut = '';

    /** @var array<int, string> */
    public array $removing = [];

    /** @var array<int, string> */
    public array $adding = [];

    public function boot(): void
    {
        Gate::authorize('viewAny', Cohort::class);
    }

    public function updatedSearchIn(): void
    {
        $this->resetPage('in');
        $this->removing = [];
    }

    public function updatedSearchOut(): void
    {
        $this->resetPage('out');
        $this->adding = [];
    }

    public function add(): void
    {
        Gate::authorize('update', $this->cohort);
        $count = Cohorts::add($this->cohort, array_map(intval(...), $this->adding));

        $this->adding = [];
        Flux::toast(variant: 'success', text: trans_choice('{1} :count person added.|[0,*] :count people added.', $count));
    }

    public function remove(): void
    {
        Gate::authorize('update', $this->cohort);

        // detach() without ids would empty the cohort.
        $count = $this->removing === [] ? 0 : Cohorts::remove($this->cohort, array_map(intval(...), $this->removing));

        $this->removing = [];
        Flux::toast(variant: 'success', text: trans_choice('{1} :count person removed.|[0,*] :count people removed.', $count));
    }

    public function render(): View
    {
        return view('livewire.admin.people.cohort-members', [
            'members' => $this->matching($this->searchIn)
                ->whereHas('cohorts', fn (Builder $q) => $q->whereKey($this->cohort->id))
                ->paginate(25, ['id', 'name', 'email'], 'in'),
            'others' => $this->matching($this->searchOut)
                ->whereNull('suspended_at')
                ->sureOfAddress()
                ->whereDoesntHave('cohorts', fn (Builder $q) => $q->whereKey($this->cohort->id))
                ->paginate(25, ['id', 'name', 'email'], 'out'),
        ])->title($this->cohort->name)->layoutData(['wide' => true]);
    }

    /** @return Builder<User> */
    private function matching(string $search): Builder
    {
        $like = '%'.trim($search).'%';

        return User::query()->whereNull('erased_at')
            ->where(fn (Builder $q) => $q->whereLike('name', $like)->orWhereLike('email', $like))
            ->orderBy('name')->orderBy('id');
    }
}
