<div>
    <x-page-header :title="$user->name" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Browse list of users'), 'url' => route('admin.users.index')],
        ['label' => $user->name, 'url' => null],
    ]">
        <div class="flex flex-wrap items-center gap-2">
            <x-badge>{{ $user->site_role->label() }}</x-badge>
            @if ($user->erased_at)
                <x-badge tone="danger">{{ __('Erased') }}</x-badge>
            @elseif ($user->suspended_at)
                <x-badge tone="danger">{{ __('Suspended') }}</x-badge>
            @elseif (! $user->email_verified_at)
                <x-badge tone="warning">{{ __('Email not confirmed') }}</x-badge>
            @else
                <x-badge tone="success">{{ __('Active') }}</x-badge>
            @endif
        </div>
    </x-page-header>

    <flux:error name="account" class="mb-4" />

    <div class="max-w-xl space-y-6">
        @if ($user->erased_at)
            <x-card>
                <p class="mb-2">{{ __('This person’s details were erased. Their work, marks and posts are kept.') }}</p>
                @include('livewire.admin.kept-in-backups')
            </x-card>
        @else
            <x-card>
                <h2 class="mb-4 text-lg font-semibold text-ink">{{ __('Details') }}</h2>
                @can('update', $user)
                    <form wire:submit="save" class="space-y-6">
                        <flux:input wire:model="name" :label="__('Name')" required maxlength="255" autocomplete="off" />
                        <flux:input wire:model="email" type="email" :label="__('Email')" :description="__('A new address must be confirmed before the person can use the site again.')" required maxlength="255" autocomplete="off" />
                        <flux:button type="submit" variant="primary">{{ __('Save details') }}</flux:button>
                    </form>
                @else
                    <dl class="space-y-3">
                        <div><dt class="text-sm text-muted">{{ __('Name') }}</dt><dd>{{ $user->name }}</dd></div>
                        <div><dt class="text-sm text-muted">{{ __('Email') }}</dt><dd>{{ $user->email }}</dd></div>
                    </dl>
                @endcan
            </x-card>

            @if ($fields->isNotEmpty())
                @can('update', $user)
                    <x-card>
                        <h2 class="mb-4 text-lg font-semibold text-ink">{{ __('Other fields') }}</h2>
                        <form wire:submit="saveFields" class="space-y-6">
                            @include('livewire.accounts.custom-fields')
                            <flux:button type="submit">{{ __('Save other fields') }}</flux:button>
                        </form>
                    </x-card>
                @endcan
            @endif

            <x-card>
                <h2 class="mb-2 text-lg font-semibold text-ink">{{ __('Cohorts') }}</h2>
                @forelse ($cohorts as $cohort)
                    <a href="{{ route('admin.cohorts.members', $cohort) }}" wire:navigate class="me-3 text-accent-content hover:underline">{{ $cohort->name }}</a>
                @empty
                    <p class="text-muted">{{ __('Not in any cohort.') }}</p>
                @endforelse
            </x-card>

            @can('resetSignIn', $user)
                <x-card>
                    <h2 class="mb-4 text-lg font-semibold text-ink">{{ __('Password and two-step sign-in') }}</h2>
                    <p class="mb-4 text-muted">{{ __('Nobody can see a password, not even an administrator. The person always chooses their own.') }}</p>
                    <div class="flex flex-wrap gap-2">
                        @if ($user->email_verified_at && ! $user->suspended_at)
                            <flux:button wire:click="sendPasswordLink">{{ __('Send a password reset link') }}</flux:button>
                        @endif
                        @if ($user->must_change_password)
                            <x-badge tone="info">{{ __('Has to choose a new password') }}</x-badge>
                        @else
                            <flux:button wire:click="forcePasswordChange">{{ __('Force a password change') }}</flux:button>
                        @endif
                    </div>
                    <p class="mt-3 text-sm text-muted">{{ \App\Accounts\PasswordLink::neededBy($user)
                        ? __('Forcing a change signs nobody out. The person then chooses the new password through a link in their email, so knowing the old one is not enough.')
                        : __('Forcing a change signs nobody out, and whoever knows the password now can choose the new one. If a stranger may know it, send a reset link: using it signs everyone else out.') }}</p>
                    <p class="mt-6 mb-3 flex flex-wrap items-center gap-2">
                        {{ __('Two-step sign-in') }}
                        <x-badge :tone="$user->hasEnabledTwoFactorAuthentication() ? 'success' : 'neutral'">{{ $user->hasEnabledTwoFactorAuthentication() ? __('On') : __('Off') }}</x-badge>
                    </p>
                    @if ($user->hasEnabledTwoFactorAuthentication())
                        <flux:button wire:click="resetTwoStep" wire:confirm="{{ __('Turn off two-step sign-in for :name? Do this only when you are sure who is asking.', ['name' => $user->name]) }}">{{ __('Reset two-step sign-in') }}</flux:button>
                    @endif
                </x-card>
            @endcan

            @if (! $user->email_verified_at && ! $user->suspended_at)
                @can('update', $user)
                    <x-card>
                        <h2 class="mb-2 text-lg font-semibold text-ink">{{ __('Invitation') }}</h2>
                        <p class="mb-4 text-muted">{{ __('This person has not confirmed their email. A new invitation lets them choose a new password and stops any earlier link.') }}</p>
                        <flux:button wire:click="resendInvitation">{{ __('Send a new invitation') }}</flux:button>
                    </x-card>
                @endcan
            @endif

            @can('changeRole', $user)
                <x-card>
                    <h2 class="mb-4 text-lg font-semibold text-ink">{{ __('Site role') }}</h2>
                    <form wire:submit="changeRole" class="space-y-6">
                        <flux:select wire:model="role" :label="__('Role')" :description="__('Administrators control the whole site. Managers run courses and add members. Members get a role in each course.')">
                            @foreach ($roles as $option)
                                <option value="{{ $option->value }}">{{ $option->label() }}</option>
                            @endforeach
                        </flux:select>
                        <flux:button type="submit">{{ __('Change role') }}</flux:button>
                    </form>
                </x-card>
            @endcan

            @can('suspend', $user)
                <x-card>
                    <h2 class="mb-2 text-lg font-semibold text-ink">{{ __('Access') }}</h2>
                    @if ($user->suspended_at)
                        <p class="mb-4 text-muted">{{ __('Suspended since') }} <x-datetime :value="$user->suspended_at" />. {{ __('Their work is kept.') }}</p>
                        <flux:button wire:click="reinstate">{{ __('Let them back in') }}</flux:button>
                    @else
                        <p class="mb-4 text-muted">{{ __('Suspending signs this person out and stops them signing in. Their work is kept and you can undo it.') }}</p>
                        <flux:button wire:click="suspend" wire:confirm="{{ __('Suspend :name?', ['name' => $user->name]) }}">{{ __('Suspend account') }}</flux:button>
                    @endif
                </x-card>
            @endcan

            @can('erase', $user)
                <x-card>
                    <h2 class="mb-2 text-lg font-semibold text-ink">{{ __('Erase personal details') }}</h2>
                    <p class="mb-4 text-muted">{{ __('Removes the name, email and sign-in details for good. Submitted work, marks and posts stay under “Former user”.') }}</p>
                    <flux:modal.trigger name="erase-user">
                        <flux:button variant="danger">{{ __('Erase account') }}</flux:button>
                    </flux:modal.trigger>
                </x-card>

                <flux:modal name="erase-user" class="max-w-md" :aria-label="__('Erase account')">
                    <div class="space-y-4">
                        <h2 class="text-lg font-semibold text-ink">{{ __('Erase :name?', ['name' => $user->name]) }}</h2>
                        <p>{{ __('This cannot be undone. The person will not be able to sign in again.') }}</p>
                        @include('livewire.admin.kept-in-backups')
                        <div class="flex justify-end gap-3">
                            <flux:modal.close><flux:button variant="ghost">{{ __('Keep account') }}</flux:button></flux:modal.close>
                            <flux:button variant="danger" wire:click="erase">{{ __('Erase for good') }}</flux:button>
                        </div>
                    </div>
                </flux:modal>
            @endcan
        @endif
    </div>
</div>
