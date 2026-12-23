@use('App\Livewire\Notifications\NotificationPreferences')

<div>
    <x-page-header :title="__('Notification preferences')" :breadcrumbs="[
        ['label' => __('Preferences'), 'url' => Route::has('preferences') ? route('preferences') : null],
        ['label' => __('Notification preferences'), 'url' => null],
    ]" />

    <div class="mb-6 space-y-4">
        <x-toggle :label="__('Disable notifications')" :description="__('Stops every kind listed here. Mail about your account, such as a password link, still comes.')" wire:model.live="disabled" />
        <x-toggle :label="__('Allow email')" :description="__('When this is off, nothing in the Email column is sent.')" wire:model.live="email" />
    </div>

    <x-table :aria-label="__('Notification preferences')">
        <x-slot:head>
            <th scope="col">{{ __('Tell me about') }}</th>
            <th scope="col">{{ __('Web') }}</th>
            <th scope="col">{{ __('Email') }}</th>
        </x-slot:head>
        @foreach ($groups as $group => $types)
            <tr wire:key="group-{{ Str::slug($group) }}">
                <th scope="colgroup" colspan="3" class="bg-sunk text-start font-bold">{{ __($group) }}</th>
            </tr>
            @foreach ($types as $type)
                <tr wire:key="type-{{ $type['key'] }}">
                    <th scope="row" class="text-start font-normal">{{ __($type['label']) }}</th>
                    @foreach (['web' => __('Web'), 'mail' => __('Email')] as $channel => $name)
                        <td>
                            @if ($type[$channel] === null)
                                <span class="text-muted">&ndash;<span class="sr-only">{{ __('Not available') }}</span></span>
                            @else
                                <flux:switch wire:model.live="chosen.{{ NotificationPreferences::slug($type['key']) }}.{{ $channel }}" :disabled="$disabled || ($channel === 'mail' && ! $email)" :aria-label="$name.': '.__($type['label'])" />
                            @endif
                        </td>
                    @endforeach
                </tr>
            @endforeach
        @endforeach
    </x-table>
</div>
