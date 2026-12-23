<div>
    <x-page-header :title="__('Site administrators')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('Site administrators'), 'url' => null],
    ]">{{ __('Administrators control the whole site. Managers run every course and add members.') }}</x-page-header>

    <flux:error name="account" class="mb-4" />

    <div class="flex flex-col gap-6">
        @foreach (['admin' => __('Administrators'), 'manager' => __('Managers')] as $key => $title)
            <x-card>
                <h2 class="mb-3 text-lg font-bold">{{ $title }} ({{ $people->get($key, collect())->count() }})</h2>
                <ul class="divide-y divide-line">
                    @forelse ($people->get($key, []) as $person)
                        <li wire:key="person-{{ $person->id }}" class="flex flex-wrap items-center justify-between gap-2 py-2">
                            <span class="min-w-0">
                                <flux:link :href="route('admin.users.edit', $person)" wire:navigate>{{ $person->name }}</flux:link>
                                @if ($person->suspended_at)<x-badge tone="danger">{{ __('Suspended') }}</x-badge>@endif
                                @unless ($person->hasEnabledTwoFactorAuthentication())<x-badge tone="warning">{{ __('No two-step sign-in') }}</x-badge>@endunless
                                <span class="block text-sm wrap-anywhere text-muted">{{ $person->email }}</span>
                            </span>
                            @unless ($person->is(auth()->user()))
                                <flux:button size="sm" wire:click="remove({{ $person->id }})" wire:confirm="{{ __('Make :name an ordinary member?', ['name' => $person->name]) }}">{{ __('Remove') }}<span class="sr-only"> {{ $person->name }}</span></flux:button>
                            @endunless
                        </li>
                    @empty
                        <li class="py-2 text-muted">{{ __('Nobody yet.') }}</li>
                    @endforelse
                </ul>
            </x-card>
        @endforeach

        <x-card>
            <h2 class="mb-3 text-lg font-bold">{{ __('Give someone a site role') }}</h2>
            <form wire:submit="add" class="grid items-start gap-4 sm:grid-cols-[2fr_1fr_auto]">
                <flux:input wire:model="email" type="email" :label="__('Email address of an existing user')" required autocomplete="off" />
                <flux:select wire:model="role" :label="__('Role')">
                    <option value="admin">{{ __('Administrator') }}</option>
                    <option value="manager">{{ __('Manager') }}</option>
                </flux:select>
                <flux:button type="submit" variant="primary" class="sm:mt-6">{{ __('Add') }}</flux:button>
            </form>
        </x-card>
    </div>
</div>
