{{-- On the course page, only when the folder is set to show its files there. --}}
@if ($activity->folder?->inline && ($files = App\Resources\FolderContents::files($activity))->isNotEmpty())
    <div class="rounded-md border border-line p-3">
        @include('livewire.resources.folder-tree', ['tree' => App\Resources\FolderContents::tree($files), 'expanded' => $activity->folder->show_expanded])
        @if ($activity->folder->show_download)
            <flux:button size="sm" icon="arrow-down-tray" class="mt-3" :href="route('folders.download', $activity)" :aria-label="__('Download folder :title', ['title' => $activity->title])">{{ __('Download folder') }}</flux:button>
        @endif
    </div>
@endif
