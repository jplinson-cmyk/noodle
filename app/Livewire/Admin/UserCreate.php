<?php

namespace App\Livewire\Admin;

use App\Accounts\Cohorts;
use App\Accounts\CustomFields;
use App\Accounts\NewAccount;
use App\Concerns\ProfileValidationRules;
use App\Enums\SiteRole;
use App\Models\Cohort;
use App\Models\User;
use App\People\Accounts;
use App\Settings\EmailDomains;
use Flux\Flux;
use Illuminate\Contracts\View\View;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Livewire\Attributes\Title;
use Livewire\Component;

/** People choose their own password through the emailed link, unless an administrator gives them a first one. */
#[Title('Add a new user')]
class UserCreate extends Component
{
    use ProfileValidationRules;

    public string $name = '';

    public string $email = '';

    public string $role = 'member';

    /** Empty means the site's time zone. */
    public string $timezone = '';

    public string $cohort = '';

    public bool $invite = true;

    /** Only used without an invitation. */
    public string $password = '';

    public bool $mustChange = true;

    /** @var array<string, mixed> shortname => answer */
    public array $custom = [];

    public function boot(): void
    {
        Gate::authorize('create', [User::class, SiteRole::Member]);
    }

    public function mount(): void
    {
        $this->custom = CustomFields::forForm(null, CustomFields::all());
    }

    public function save(): void
    {
        $this->name = trim($this->name);
        $this->email = Str::lower(trim($this->email));
        $fields = CustomFields::all();

        // Whoever sets a password can sign in as that person, so it follows the same rule as resetting one.
        abort_unless($this->invite || auth()->user()->isAdmin(), 403);

        $rules = $this->profileRules();
        $input = $this->validate([
            ...$rules,
            'email' => [...$rules['email'], new EmailDomains],
            'role' => ['required', Rule::enum(SiteRole::class)],
            'timezone' => ['nullable', 'timezone:all'],
            'cohort' => ['nullable', 'integer', Rule::exists(Cohort::class, 'id')],
            'mustChange' => ['boolean'],
            ...($this->invite ? [] : ['password' => ['required', 'string', Password::default()]]),
            ...CustomFields::rules($fields, false),
        ], attributes: CustomFields::labels($fields));
        $role = SiteRole::from($input['role']);

        Gate::authorize('create', [User::class, $role]);

        try {
            $user = $this->invite
                ? Accounts::invite($input['name'], $input['email'], $role)
                : NewAccount::create($input['name'], $input['email'], $role, $input['password'], $input['mustChange']);
        } catch (UniqueConstraintViolationException) {
            $this->addError('email', __('validation.unique', ['attribute' => 'email']));

            return;
        }

        $user->forceFill(['timezone' => $input['timezone'] ?: null])->save();
        CustomFields::save($user, $fields, $input['custom'] ?? []);

        if ($input['cohort']) {
            Cohorts::add(Cohort::findOrFail($input['cohort']), [$user->id]);
        }

        Flux::toast(variant: 'success', text: $this->invite
            ? __('Invitation sent to :email.', ['email' => $user->email])
            : __('Account made for :email. No email was sent.', ['email' => $user->email]));
        $this->redirectRoute('admin.users.index', navigate: true);
    }

    public function render(): View
    {
        return view('livewire.admin.user-create', [
            'roles' => array_filter(SiteRole::cases(), fn (SiteRole $role) => Gate::allows('create', [User::class, $role])),
            'timezones' => timezone_identifiers_list(),
            'cohorts' => Cohort::orderBy('name')->get(['id', 'name']),
            'fields' => CustomFields::all(),
        ]);
    }
}
