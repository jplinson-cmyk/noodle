<div class="space-y-4" @unless ($paused) wire:poll.30s @endunless>
    @include('livewire.reports.header')

    <flux:button wire:click="$toggle('paused')">{{ $paused ? __('Resume live updates') : __('Pause live updates') }}</flux:button>

    @if ($rows === [])
        <x-empty-state icon="clipboard-document-list" :title="__('Nothing happened yet')" />
    @else
        @include('livewire.reports.log-table')
    @endif
</div>
