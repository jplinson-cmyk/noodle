@props(['files'])

@if (count($files))
    <ul {{ $attributes->class('divide-y divide-line rounded-lg border border-line bg-surface') }}>
        @foreach ($files as $file)
            <li wire:key="file-{{ $file->id }}">
                <a href="{{ route('files.show', $file) }}" target="_blank" class="flex items-center gap-3 px-4 py-3 text-sm hover:bg-sunk-strong">
                    <flux:icon.paper-clip variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                    <span class="min-w-0 flex-1 truncate text-accent-content">{{ $file->name }}</span>
                    <span class="shrink-0 text-muted">{{ $file->size >= 1048576 ? round($file->size / 1048576, 1)." MB" : max(1, round($file->size / 1024))." KB" }}</span>
                    <span class="sr-only">{{ __('(opens in a new tab)') }}</span>
                </a>
            </li>
        @endforeach
    </ul>
@endif
