@php
    $file = $activity->files->firstWhere('collection', 'content');
    $display = $file ? $activity->fileDisplay($file) : null;
@endphp

<div class="space-y-4">
    @if (! $file)
        <x-alert tone="warning">{{ __('This file is missing.') }}</x-alert>
    @else
        @if ($display === 'embed')
            @include('livewire.resources.player', ['file' => $file, 'label' => $activity->title])
        @endif

        <p>
            <a href="{{ $display === 'download' ? route('files.download', $file) : route('files.show', $file) }}"
                @if (in_array($display, ['embed', 'popup'], true)) target="_blank" @endif
                class="inline-flex items-center gap-2 text-accent-content underline-offset-4 hover:underline">
                <flux:icon :name="$display === 'download' ? 'arrow-down-tray' : $file->icon()" variant="mini" class="shrink-0" aria-hidden="true" />
                <span class="wrap-anywhere">{{ $display === 'download' ? __('Download :name', ['name' => $file->name]) : __('Open :name', ['name' => $file->name]) }}</span>
                @if (in_array($display, ['embed', 'popup'], true))
                    <span class="sr-only">{{ __('(opens in a new tab)') }}</span>
                @endif
            </a>
        </p>

        @include('livewire.resources.inline.file')
    @endif
</div>
