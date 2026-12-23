{{-- Expects $tree from FolderContents::tree() and $expanded. Includes itself for each folder. --}}
<ul class="space-y-1">
    @foreach ($tree['folders'] as $name => $branch)
        <li>
            <details @if ($expanded) open @endif class="group">
                <summary class="flex cursor-pointer list-none items-center gap-2 rounded-sm py-1 font-medium [&::-webkit-details-marker]:hidden">
                    <flux:icon.chevron-right variant="micro" class="shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
                    <flux:icon.folder variant="mini" class="shrink-0 text-kind-resource" aria-hidden="true" />
                    <span class="wrap-anywhere">{{ $name }}</span>
                </summary>
                <div class="ps-6">
                    @include('livewire.resources.folder-tree', ['tree' => $branch])
                </div>
            </details>
        </li>
    @endforeach
    @foreach ($tree['files'] as $file)
        <li class="flex flex-wrap items-center gap-x-3 py-1">
            <a href="{{ $file->kind() === 'other' ? route('files.download', $file) : route('files.show', $file) }}"
                @if ($file->kind() !== 'other') target="_blank" @endif
                class="inline-flex min-w-0 items-center gap-2 text-accent-content underline-offset-4 hover:underline">
                <flux:icon :name="$file->icon()" variant="mini" class="shrink-0" aria-hidden="true" />
                <span class="wrap-anywhere">{{ $file->name }}</span>
                @if ($file->kind() !== 'other')
                    <span class="sr-only">{{ __('(opens in a new tab)') }}</span>
                @endif
            </a>
            <span class="text-sm text-muted">{{ $file->sizeLabel() }}, <x-datetime :value="$file->created_at" /></span>
        </li>
    @endforeach
</ul>
