<?php

namespace App\Livewire\Admin\People;

use App\Enums\SiteRole;
use App\Models\User;
use App\People\Accounts;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Livewire\Attributes\Title;
use Livewire\Component;

/** The people with a role on the whole site. */
#[Title('Site administrators')]
class Administrators extends Component
{
    public string $email = '';

    public string $role = 'admin';

    public function boot(): void
    {
        Gate::authorize('manage-settings');
    }

    public function add(): void
    {
        $this->email = Str::lower(trim($this->email));
        $input = $this->validate([
            'email' => ['required', 'email'],
            'role' => ['required', Rule::in([SiteRole::Admin->value, SiteRole::Manager->value])],
        ]);

        $person = User::where('email', $input['email'])->whereNull('erased_at')->first();

        if ($person === null) {
            throw ValidationException::withMessages(['email' => __('Nobody on this site uses this address.')]);
        }

        Gate::authorize('changeRole', $person);
        Accounts::changeRole($person, SiteRole::from($input['role']));

        $this->reset('email');
        Flux::toast(variant: 'success', text: __('Role changed.'));
    }

    public function remove(int $id): void
    {
        $person = User::whereNull('erased_at')->findOrFail($id);
        Gate::authorize('changeRole', $person);

        Accounts::changeRole($person, SiteRole::Member);
        Flux::toast(variant: 'success', text: __('Role changed.'));
    }

    public function render(): View
    {
        return view('livewire.admin.people.administrators', [
            'people' => User::whereIn('site_role', [SiteRole::Admin, SiteRole::Manager])->whereNull('erased_at')
                ->orderBy('name')->orderBy('id')->get()->groupBy(fn (User $person) => $person->site_role->value),
        ]);
    }
}
