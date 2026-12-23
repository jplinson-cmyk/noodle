<flux:dropdown position="bottom" align="end">
    <flux:button size="xs" variant="ghost" icon="ellipsis-vertical" :aria-label="__('Actions for :name', ['name' => $item->name])" />
    <flux:menu>
        @if ($kindOf === 'file')
            <flux:menu.item icon="arrow-down-tray" :href="route($download, $item)">{{ __('Download') }}</flux:menu.item>
        @endif
        <flux:menu.item icon="pencil-square" wire:click="ask('rename', '{{ $kindOf }}', {{ $item->id }})">{{ __('Rename') }}</flux:menu.item>
        <flux:menu.item icon="folder-arrow-down" wire:click="ask('move', '{{ $kindOf }}', {{ $item->id }})">{{ __('Move') }}</flux:menu.item>
        <flux:menu.item icon="trash" variant="danger" wire:click="ask('delete', '{{ $kindOf }}', {{ $item->id }})">{{ __('Delete') }}</flux:menu.item>
    </flux:menu>
</flux:dropdown>
