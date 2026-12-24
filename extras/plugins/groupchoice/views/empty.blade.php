{{-- Shown when no group is offered. Needs $activity. --}}
<x-empty-state icon="user-group" :title="__('There are no groups to choose from yet')">
    @can('update', $activity)
        {{ __('Tick the groups students can choose in the settings of this activity.') }}
        <x-slot:actions>
            <flux:button variant="primary" :href="route('activities.edit', $activity)" wire:navigate>{{ __('Open the settings') }}</flux:button>
        </x-slot:actions>
    @endcan
</x-empty-state>
