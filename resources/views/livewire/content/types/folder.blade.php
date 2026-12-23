@php
    $files = App\Resources\FolderContents::files($activity);
    $canEdit = auth()->user()->can('update', $activity);
@endphp

<div class="space-y-4">
    @if ($files->isEmpty())
        <x-empty-state icon="folder-open" :title="__('This folder is empty')">
            @if ($canEdit)
                <x-slot:actions>
                    <flux:button variant="primary" :href="route('folders.files', $activity)" wire:navigate>{{ __('Add files') }}</flux:button>
                </x-slot:actions>
            @endif
        </x-empty-state>
    @else
        <x-card>
            @include('livewire.resources.folder-tree', ['tree' => App\Resources\FolderContents::tree($files), 'expanded' => $activity->folder->show_expanded])
        </x-card>

        <div class="flex flex-wrap gap-2">
            @if ($activity->folder->show_download)
                <flux:button icon="arrow-down-tray" :href="route('folders.download', $activity)">{{ __('Download folder') }}</flux:button>
            @endif
            @if ($canEdit)
                <flux:button :href="route('folders.files', $activity)" wire:navigate>{{ __('Edit files') }}</flux:button>
            @endif
        </div>
    @endif
</div>
