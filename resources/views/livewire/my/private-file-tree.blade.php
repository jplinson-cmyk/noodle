{{-- Everything inside one folder, and inside the folders in it. $inside is the id of the folder; 0 is the top. --}}
<ul @class(['flex flex-col', 'ms-3 border-s border-line ps-3' => $inside])>
    @foreach ($tree['folders']->get($inside, []) as $item)
        <li wire:key="tree-folder-{{ $item->id }}" class="relative">
            {{-- Which folders are open is the browser's business. --}}
            <details open wire:ignore.self>
                <summary class="flex min-h-10 cursor-pointer items-center gap-2 rounded-sm pe-12 hover:bg-sunk">
                    <flux:icon.folder variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                    <span @class(['min-w-0 wrap-anywhere', 'font-bold' => $folderId === $item->id])>{{ $item->name }}</span>
                    @if ($folderId === $item->id)<span class="text-sm text-muted">{{ __('(new files go here)') }}</span>@endif
                </summary>
                @if ($folderId !== $item->id)
                    <button type="button" wire:click="open({{ $item->id }})" class="ms-7 cursor-pointer rounded-sm text-sm text-accent-content hover:underline">{{ __('Add files here') }}<span class="sr-only">: {{ $item->name }}</span></button>
                @endif
                @include('livewire.my.private-file-tree', ['inside' => $item->id])
            </details>
            <div class="absolute end-0 top-1">@include('livewire.my.private-file-menu', ['kindOf' => 'folder'])</div>
        </li>
    @endforeach
    @foreach ($tree['files']->get($inside, []) as $item)
        <li wire:key="tree-file-{{ $item->id }}" class="flex min-h-10 items-center gap-2">
            <flux:icon :name="$icon($item->mime)" variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
            <a href="{{ route('files.show', $item) }}" target="_blank" class="min-w-0 flex-1 wrap-anywhere text-accent-content hover:underline">{{ $item->name }}</a>
            @include('livewire.my.private-file-menu', ['kindOf' => 'file'])
        </li>
    @endforeach
</ul>
