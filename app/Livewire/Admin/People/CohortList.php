<?php

namespace App\Livewire\Admin\People;

use App\Accounts\Cohorts;
use App\Models\Cohort;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Validation\Rule;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;
use Livewire\WithPagination;

#[Title('Cohorts')]
class CohortList extends Component
{
    use WithPagination;

    #[Url(as: 'q', except: '')]
    public string $search = '';

    /** The cohort in the form, null for a new one. */
    #[Locked]
    public ?int $editing = null;

    public string $name = '';

    public string $code = '';

    public string $description = '';

    public bool $visible = true;

    public function boot(): void
    {
        Gate::authorize('viewAny', Cohort::class);
    }

    public function updatedSearch(): void
    {
        $this->resetPage();
    }

    public function open(?int $id = null): void
    {
        $cohort = $id ? Cohort::findOrFail($id) : new Cohort;
        $this->resetErrorBag();
        $this->editing = $id;
        $this->name = (string) $cohort->name;
        $this->code = (string) $cohort->code;
        $this->description = (string) $cohort->description;
        $this->visible = $cohort->visible;
        Flux::modal('cohort')->show();
    }

    public function save(): void
    {
        $cohort = $this->editing ? Cohort::findOrFail($this->editing) : new Cohort;
        $cohort->exists ? Gate::authorize('update', $cohort) : Gate::authorize('create', Cohort::class);

        $this->name = trim($this->name);
        $this->code = trim($this->code);
        $input = $this->validate([
            'name' => ['required', 'string', 'max:100'],
            'code' => ['nullable', 'string', 'max:100', Rule::unique(Cohort::class)->ignore($this->editing)],
            'description' => ['nullable', 'string', 'max:5000'],
            'visible' => ['boolean'],
        ], attributes: ['code' => __('cohort ID')]);

        Cohorts::save($cohort, ['code' => $input['code'] ?: null, 'description' => $input['description'] ?: null] + $input);

        Flux::modal('cohort')->close();
        Flux::toast(variant: 'success', text: __('Cohort saved.'));
    }

    public function delete(int $id): void
    {
        $cohort = Cohort::findOrFail($id);
        Gate::authorize('delete', $cohort);

        Cohorts::delete($cohort);
        Flux::toast(variant: 'success', text: __('Cohort deleted.'));
    }

    public function render(): View
    {
        $like = '%'.trim($this->search).'%';

        return view('livewire.admin.people.cohort-list', [
            'cohorts' => Cohort::withCount('members')
                ->where(fn ($q) => $q->whereLike('name', $like)->orWhereLike('code', $like))
                ->orderBy('name')->orderBy('id')
                ->paginate(30),
        ]);
    }
}
