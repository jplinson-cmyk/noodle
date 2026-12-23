<?php

namespace App\Livewire\Admin;

use App\Accounts\CustomFields;
use App\Accounts\PasswordLink;
use App\Audit\Audit;
use App\Concerns\ProfileValidationRules;
use App\Enums\SiteRole;
use App\Models\User;
use App\Notifications\Profile\SignInChanged;
use App\People\Accounts;
use App\Settings\EmailDomains;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Laravel\Fortify\Actions\DisableTwoFactorAuthentication;
use Livewire\Attributes\Locked;
use Livewire\Component;

class UserEdit extends Component
{
    use ProfileValidationRules;

    #[Locked]
    public User $user;

    public string $name = '';

    public string $email = '';

    public string $role = '';

    /** @var array<string, mixed> shortname => answer */
    public array $custom = [];

    public function mount(): void
    {
        $this->custom = CustomFields::forForm($this->user, CustomFields::all());
        $this->name = $this->user->name;
        $this->email = $this->user->email;
        $this->role = $this->user->site_role->value;
    }

    public function save(): void
    {
        $this->allow('update');

        $this->name = trim($this->name);
        $this->email = Str::lower(trim($this->email));
        $rules = $this->profileRules($this->user->id);

        // An address from before the site limited them may stay.
        if ($this->email !== $this->user->email) {
            $rules['email'][] = new EmailDomains;
            // The new address can reset the password, so for your own account the password is asked first.
            $this->user->is(Auth::user()) && throw ValidationException::withMessages(['email' => __('To change your own address, use "Edit profile" in your settings. It asks for your password.')]);
        }

        $input = $this->validate($rules);

        Accounts::update($this->user, $input['name'], $input['email']);
        Flux::toast(variant: 'success', text: __('Details saved.'));
    }

    public function saveFields(): void
    {
        $this->allow('update');
        $fields = CustomFields::editableBy(Auth::user());
        abort_if($fields->isEmpty(), 403);

        $input = $this->validate(CustomFields::rules($fields, false, $this->user), attributes: CustomFields::labels($fields));
        CustomFields::save($this->user, $fields, $input['custom'] ?? []);
        Audit::log('user.updated', $this->user);
        Flux::toast(variant: 'success', text: __('Details saved.'));
    }

    public function sendPasswordLink(): void
    {
        $this->allow('resetSignIn');
        abort_if(! $this->user->hasVerifiedEmail() || $this->user->suspended_at, 403);

        PasswordLink::send($this->user);
        Flux::toast(variant: 'success', text: __('Link sent to :email.', ['email' => $this->user->email]));
    }

    public function forcePasswordChange(): void
    {
        $this->allow('resetSignIn');
        $this->user->forceFill(['must_change_password' => true])->save();
        Audit::log('user.password_change_forced', $this->user);
        Flux::toast(variant: 'success', text: __('They choose a new password when they next open the site.'));
    }

    /** For someone who lost their phone and their recovery codes. */
    public function resetTwoStep(DisableTwoFactorAuthentication $disable): void
    {
        $this->allow('resetSignIn');
        $disable($this->user);
        Audit::log('user.two_factor_reset', $this->user);
        $this->user->notify(new SignInChanged(__('Two-step sign-in was turned off')));
        Flux::toast(variant: 'success', text: __('Two-step sign-in is off for this person.'));
    }

    public function changeRole(): void
    {
        $this->allow('changeRole');
        $this->validate(['role' => ['required', Rule::enum(SiteRole::class)]]);

        Accounts::changeRole($this->user, SiteRole::from($this->role));
        Flux::toast(variant: 'success', text: __('Role changed.'));
    }

    public function resendInvitation(): void
    {
        $this->allow('update');
        abort_if($this->user->hasVerifiedEmail() || $this->user->suspended_at, 403);

        Accounts::resendInvitation($this->user);
        Flux::toast(variant: 'success', text: __('New invitation sent.'));
    }

    public function suspend(): void
    {
        $this->allow('suspend');
        Accounts::suspend($this->user);
        Flux::toast(variant: 'success', text: __('Account suspended.'));
    }

    public function reinstate(): void
    {
        $this->allow('suspend');
        Accounts::reinstate($this->user);
        Flux::toast(variant: 'success', text: __('Account active again.'));
    }

    public function erase(): void
    {
        $this->allow('erase');
        Accounts::erase($this->user);
        Flux::toast(variant: 'success', text: __('Account erased.'));
        $this->redirectRoute('admin.users.index', navigate: true);
    }

    public function render(): View
    {
        // Someone may view their own account by policy, but this is an admin page.
        Gate::authorize('viewAny', User::class);
        Gate::authorize('view', $this->user);

        return view('livewire.admin.user-edit', [
            'roles' => SiteRole::cases(),
            'fields' => CustomFields::editableBy(Auth::user()),
            'cohorts' => $this->user->cohorts()->orderBy('name')->get(['cohorts.id', 'name']),
        ])->title($this->user->name);
    }

    private function allow(string $ability): void
    {
        abort_if((bool) $this->user->erased_at, 404);
        Gate::authorize('viewAny', User::class);
        Gate::authorize($ability, $this->user);
    }
}
