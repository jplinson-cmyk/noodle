@php
    $me = auth()->user();
    $heads = ['name' => __('Name'), 'email' => __('Email address'), 'last_access_at' => __('Last access')];
@endphp
<div x-data>
    <x-page-header :title="__('Browse list of users')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Browse list of users'), 'url' => null],
    ]">
        {{ trans_choice('{0} No people|{1} :count person|[2,*] :count people', $users->total()) }}
        <x-slot:actions>
            <flux:button icon="arrow-up-tray" :href="route('admin.users.upload')" wire:navigate>{{ __('Upload users') }}</flux:button>
            <flux:button variant="primary" icon="user-plus" :href="route('admin.users.create')" wire:navigate>{{ __('Add a new user') }}</flux:button>
        </x-slot:actions>
    </x-page-header>

    <div class="mb-4 grid items-end gap-4 rounded-md border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-3" role="search" aria-label="{{ __('Filters') }}">
        <flux:input type="search" wire:model.live.debounce.300ms="search" :label="__('Name or email')" />
        <flux:select wire:model.live="status" :label="__('Show')">
            <option value="">{{ __('Everyone') }}</option>
            <option value="active">{{ __('Active') }}</option>
            <option value="invited">{{ __('Email not confirmed') }}</option>
            <option value="suspended">{{ __('Suspended') }}</option>
        </flux:select>
        <flux:select wire:model.live="role" :label="__('Site role')">
            <option value="">{{ __('Any') }}</option>
            @foreach (\App\Enums\SiteRole::cases() as $option)
                <option value="{{ $option->value }}">{{ $option->label() }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="cohort" :label="__('Cohort')">
            <option value="">{{ __('Any') }}</option>
            @foreach ($cohorts as $option)
                <option value="{{ $option->id }}">{{ $option->name }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="away" :label="__('Last access')">
            <option value="">{{ __('Any time') }}</option>
            <option value="30">{{ __('More than 30 days ago') }}</option>
            <option value="90">{{ __('More than 90 days ago') }}</option>
            <option value="365">{{ __('More than a year ago') }}</option>
            <option value="never">{{ __('Never') }}</option>
        </flux:select>
        <flux:button wire:click="clearFilters" :disabled="! $filtered">{{ __('Clear filters') }}</flux:button>
    </div>

    <p class="sr-only" role="status">{{ trans_choice('{0} No people found|{1} :count person found|[2,*] :count people found', $users->total()) }}</p>
    <flux:error name="selected" class="mb-4" />
    <flux:error name="account" class="mb-4" />

    @if ($users->isEmpty())
        <x-empty-state icon="users" :title="__('No one matches')">{{ __('Try a different name, email or filter.') }}</x-empty-state>
    @else
        <x-table :aria-label="__('Users')">
            <x-slot:head>
                <th scope="col"><span class="sr-only">{{ __('Select') }}</span></th>
                @foreach ($heads as $column => $label)
                    <th scope="col" @class(['max-sm:hidden' => $column !== 'name']) aria-sort="{{ $sort !== $column ? 'none' : ($descending ? 'descending' : 'ascending') }}">
                        <button type="button" wire:click="sortBy('{{ $column }}')" class="inline-flex cursor-pointer items-center gap-1 font-bold">
                            {{ $label }}
                            @if ($sort === $column)
                                <flux:icon :name="$descending ? 'chevron-down' : 'chevron-up'" variant="micro" aria-hidden="true" />
                            @endif
                        </button>
                    </th>
                @endforeach
                <th scope="col" class="max-lg:hidden">{{ __('Cohorts') }}</th>
                <th scope="col" class="max-sm:hidden">{{ __('Site role') }}</th>
                <th scope="col">{{ __('Status') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($users as $user)
                <tr wire:key="user-{{ $user->id }}">
                    <td class="w-px"><flux:checkbox wire:model="selected" value="{{ $user->id }}" :aria-label="__('Select :name', ['name' => $user->name])" /></td>
                    <th scope="row">
                        <flux:link :href="route('admin.users.edit', $user)" wire:navigate>{{ $user->name }}</flux:link>
                        <span class="block text-sm font-normal wrap-anywhere text-muted sm:hidden">{{ $user->email }}</span>
                    </th>
                    <td class="max-sm:hidden">{{ $user->email }}</td>
                    <td class="max-sm:hidden">
                        @if ($user->last_access_at)
                            <x-datetime :value="$user->last_access_at" />
                        @else
                            {{ __('Never') }}
                        @endif
                    </td>
                    <td class="max-lg:hidden">{{ $user->cohorts->pluck('name')->implode(', ') }}</td>
                    <td class="max-sm:hidden">{{ $user->site_role->label() }}</td>
                    <td>
                        @if ($user->suspended_at)
                            <x-badge tone="danger">{{ __('Suspended') }}</x-badge>
                        @elseif (! $user->email_verified_at)
                            <x-badge tone="warning">{{ __('Email not confirmed') }}</x-badge>
                        @else
                            <x-badge tone="success">{{ __('Active') }}</x-badge>
                        @endif
                    </td>
                    <td class="w-px">
                        {{-- The server checks every action again. This only leaves out what would be refused. --}}
                        @if ($me->isAdmin() && ! $me->is($user))
                            <flux:dropdown position="bottom" align="end">
                                <flux:button size="sm" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :name', ['name' => $user->name])" />
                                <flux:menu>
                                    <flux:menu.item icon="pencil-square" :href="route('admin.users.edit', $user)" wire:navigate>{{ __('Edit') }}</flux:menu.item>
                                    @if ($user->suspended_at)
                                        <flux:menu.item icon="lock-open" wire:click="reinstate({{ $user->id }})">{{ __('Let them back in') }}</flux:menu.item>
                                    @else
                                        <flux:menu.item icon="envelope" wire:click="sendPasswordLink({{ $user->id }})">{{ $user->email_verified_at ? __('Send a password reset link') : __('Send a new invitation') }}</flux:menu.item>
                                        <flux:menu.item icon="no-symbol" wire:click="suspend({{ $user->id }})" wire:confirm="{{ __('Suspend :name?', ['name' => $user->name]) }}">{{ __('Suspend') }}</flux:menu.item>
                                    @endif
                                    <flux:menu.item icon="trash" variant="danger" wire:click="askErase({{ $user->id }})">{{ __('Delete') }}</flux:menu.item>
                                </flux:menu>
                            </flux:dropdown>
                        @endif
                    </td>
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$users" class="mt-4" />

        <x-sticky-footer>
            <div class="flex flex-wrap items-center gap-2">
                <span role="status"><span x-text="$wire.selected.length">{{ count($selected) }}</span> {{ __('selected') }}</span>
                <flux:button size="sm" variant="ghost" wire:click="selectPage">{{ __('Select this page') }}</flux:button>
                @if ($users->hasPages())
                    <flux:button size="sm" variant="ghost" wire:click="selectAll">{{ __('Select all :count', ['count' => $users->total()]) }}</flux:button>
                @endif
                <flux:button size="sm" variant="ghost" x-on:click="$wire.selected = []">{{ __('Clear') }}</flux:button>

                <flux:dropdown position="top" align="end" class="sm:ms-auto">
                    <flux:button icon:trailing="chevron-up" x-bind:disabled="$wire.selected.length === 0">{{ __('With selected people') }}</flux:button>
                    <flux:menu>
                        <flux:modal.trigger name="message-people"><flux:menu.item icon="envelope">{{ __('Send a message') }}</flux:menu.item></flux:modal.trigger>
                        @if ($cohorts->isNotEmpty())
                            <flux:modal.trigger name="cohort-people"><flux:menu.item icon="user-group">{{ __('Add to a cohort') }}</flux:menu.item></flux:modal.trigger>
                        @endif
                        <flux:menu.item icon="arrow-down-tray" wire:click="download">{{ __('Download as CSV') }}</flux:menu.item>
                        @if ($me->isAdmin())
                            <flux:menu.separator />
                            <flux:menu.item icon="key" wire:click="forcePasswordChange" wire:confirm="{{ __('Ask these people to choose a new password? This signs nobody out. If a stranger may know a password, send that person a reset link instead.') }}">{{ __('Force a password change') }}</flux:menu.item>
                            <flux:menu.item icon="no-symbol" wire:click="suspendSelected" wire:confirm="{{ __('Suspend these people?') }}">{{ __('Suspend') }}</flux:menu.item>
                            <flux:menu.item icon="lock-open" wire:click="reinstateSelected">{{ __('Let them back in') }}</flux:menu.item>
                            <flux:modal.trigger name="erase-people"><flux:menu.item icon="trash" variant="danger">{{ __('Delete') }}</flux:menu.item></flux:modal.trigger>
                        @endif
                    </flux:menu>
                </flux:dropdown>
            </div>
        </x-sticky-footer>
    @endif

    <flux:modal name="message-people" class="w-full max-w-lg" :aria-label="__('Send a message')">
        <form wire:submit="sendMessage" class="flex flex-col gap-4">
            <h2 class="text-lg font-bold">{{ __('Send a message') }}</h2>
            <p class="text-muted">{{ __('Goes by email and as a notification. Suspended people are left out.') }}</p>
            <flux:input wire:model="subject" :label="__('Subject')" required maxlength="150" />
            <flux:textarea wire:model="text" :label="__('Message')" rows="6" required maxlength="5000" />
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Send') }}</flux:button>
            </div>
        </form>
    </flux:modal>

    <flux:modal name="cohort-people" class="w-full max-w-md" :aria-label="__('Add to a cohort')">
        <form wire:submit="addToCohort" class="flex flex-col gap-4">
            <h2 class="text-lg font-bold">{{ __('Add to a cohort') }}</h2>
            <flux:select wire:model="toCohort" :label="__('Cohort')" required>
                <option value="">{{ __('Choose') }}</option>
                @foreach ($cohorts as $option)
                    <option value="{{ $option->id }}">{{ $option->name }}</option>
                @endforeach
            </flux:select>
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Add') }}</flux:button>
            </div>
        </form>
    </flux:modal>

    @if ($me->isAdmin())
        <flux:modal name="erase-person" class="max-w-md" :aria-label="__('Delete account')">
            <div class="flex flex-col gap-4">
                <h2 class="text-lg font-bold wrap-anywhere">{{ __('Delete :name?', ['name' => $erasingName]) }}</h2>
                <p>{{ __('The name, email address and sign-in details are removed for good. Submitted work, marks and posts stay, without a name. This cannot be undone.') }}</p>
                @include('livewire.admin.kept-in-backups')
                <div class="flex justify-end gap-2">
                    <flux:modal.close><flux:button variant="ghost">{{ __('Keep account') }}</flux:button></flux:modal.close>
                    <flux:button variant="danger" wire:click="erasePerson">{{ __('Delete for good') }}</flux:button>
                </div>
            </div>
        </flux:modal>

        <flux:modal name="erase-people" class="max-w-md" :aria-label="__('Delete accounts')">
            <div class="flex flex-col gap-4">
                <h2 class="text-lg font-bold">{{ __('Delete accounts?') }}</h2>
                <p>{{ __('Accounts to delete:') }} <strong x-text="$wire.selected.length">{{ count($selected) }}</strong></p>
                <p>{{ __('Names, email addresses and sign-in details are removed for good. Submitted work, marks and posts stay, without a name. This cannot be undone.') }}</p>
                @include('livewire.admin.kept-in-backups')
                <div class="flex justify-end gap-2">
                    <flux:modal.close><flux:button variant="ghost">{{ __('Keep accounts') }}</flux:button></flux:modal.close>
                    <flux:button variant="danger" wire:click="eraseSelected">{{ __('Delete for good') }}</flux:button>
                </div>
            </div>
        </flux:modal>
    @endif
</div>
