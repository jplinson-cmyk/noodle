<div>
    <x-page-header
        :title="__('Export calendar')"
        :breadcrumbs="[['label' => __('Calendar'), 'url' => route('calendar')], ['label' => __('Export calendar'), 'url' => null]]"
    >
        <x-slot:actions>
            <flux:button :href="route('calendar.subscriptions')" wire:navigate>{{ __('Imported calendars') }}</flux:button>
        </x-slot:actions>
    </x-page-header>
    <form wire:submit="getUrl" class="flex max-w-3xl flex-col gap-6">
        <flux:radio.group wire:model="events" :label="__('Events to export')">
            <flux:radio value="all" :label="__('All events')" />
            <flux:radio value="courses" :label="__('Events from my courses')" />
            <flux:radio value="groups" :label="__('Events from my groups')" />
            <flux:radio value="user" :label="__('My personal events')" />
        </flux:radio.group>
        <flux:radio.group wire:model.live="period" :label="__('Time period')">
            <flux:radio value="week" :label="__('This week')" />
            <flux:radio value="month" :label="__('This month')" />
            <flux:radio value="recent" :label="__('Recent and next 60 days')" />
            <flux:radio value="custom" :label="__('Custom range')" />
        </flux:radio.group>
        @if ($period === 'custom')
            <div class="grid max-w-md grid-cols-2 gap-4">
                <flux:input type="number" min="0" max="365" wire:model="back" :label="__('Days back')" />
                <flux:input type="number" min="0" max="365" wire:model="ahead" :label="__('Days ahead')" />
            </div>
        @endif
        <div class="flex flex-wrap gap-2">
            <flux:button type="submit">{{ __('Get calendar URL') }}</flux:button>
            <flux:button variant="primary" wire:click="download">{{ __('Export') }}</flux:button>
        </div>
    </form>
    @if ($url)
        <div class="mt-6 flex max-w-3xl flex-col gap-3" role="status">
            <flux:input readonly copyable :value="$url" :label="__('Calendar URL')" />
            <x-alert tone="warning">{{ __('Anyone with this address can read your calendar. Paste it only into your own calendar app.') }}</x-alert>
            <div>
                <flux:button wire:click="newUrl" wire:confirm="{{ __('The old address stops working everywhere you used it. Continue?') }}">{{ __('Replace this address') }}</flux:button>
            </div>
        </div>
    @endif
</div>
