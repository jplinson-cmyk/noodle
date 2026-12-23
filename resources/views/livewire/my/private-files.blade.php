@php
    $size = fn (int $bytes) => $bytes >= 1048576 ? round($bytes / 1048576, 1).' MB' : max(1, (int) round($bytes / 1024)).' KB';
    $icon = fn (string $mime) => match (true) {
        str_starts_with($mime, 'image/') => 'photo',
        str_starts_with($mime, 'video/') => 'film',
        str_starts_with($mime, 'audio/') => 'musical-note',
        str_contains($mime, 'zip') => 'archive-box',
        default => 'document-text',
    };
    $download = \Illuminate\Support\Facades\Route::has('files.download') ? 'files.download' : 'files.show';
    $items = $folders->map(fn ($folder) => ['folder', $folder])->values()->concat($files->map(fn ($file) => ['file', $file]));
@endphp
<div>
    <x-page-header :title="__('Private files')">{{ __('Only you can see these files.') }}</x-page-header>

    <div class="rounded-md border border-line bg-surface">
        <div class="flex flex-wrap items-center gap-2 border-b border-line bg-sunk p-2">
            <div x-data="{ progress: null }" x-on:livewire-upload-start="progress = 0" x-on:livewire-upload-progress="progress = $event.detail.progress" x-on:livewire-upload-finish="progress = null" x-on:livewire-upload-error="progress = null">
                <label class="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-sm border border-line-strong bg-surface px-3 text-sm focus-within:outline-2 focus-within:outline-accent-content hover:bg-accent-soft">
                    <flux:icon.document-plus variant="mini" aria-hidden="true" />
                    <span class="max-sm:sr-only">{{ __('Add files') }}</span>
                    <input type="file" multiple wire:model="uploads" class="sr-only">
                </label>
                <span x-show="progress !== null" x-cloak role="status" class="ms-2 text-sm">{{ __('Uploading') }} <span x-text="progress + '%'"></span></span>
            </div>
            <flux:button size="sm" icon="folder-plus" wire:click="ask('create')" :aria-label="__('Create folder')"><span class="max-sm:sr-only">{{ __('Create folder') }}</span></flux:button>
            <flux:button size="sm" icon="arrow-down-tray" :href="route('user.files.download')" :aria-label="__('Download all')"><span class="max-sm:sr-only">{{ __('Download all') }}</span></flux:button>
            <div class="ms-auto flex gap-1" role="group" aria-label="{{ __('Display') }}">
                <flux:button size="sm" variant="ghost" icon="squares-2x2" wire:click="show('icons')" :aria-pressed="$display === 'icons' ? 'true' : 'false'" :aria-label="__('Display with icons')" class="aria-pressed:bg-accent-soft!" />
                <flux:button size="sm" variant="ghost" icon="list-bullet" wire:click="show('table')" :aria-pressed="$display === 'table' ? 'true' : 'false'" :aria-label="__('Display as a table')" class="aria-pressed:bg-accent-soft!" />
                <flux:button size="sm" variant="ghost" icon="bars-3-bottom-right" wire:click="show('tree')" :aria-pressed="$display === 'tree' ? 'true' : 'false'" :aria-label="__('Display as a tree')" class="aria-pressed:bg-accent-soft!" />
            </div>
        </div>

        <nav aria-label="{{ __('Folder') }}" class="border-b border-line px-3 py-2 text-sm">
            <ol class="flex flex-wrap items-center gap-1.5">
                <li><button type="button" wire:click="open" class="cursor-pointer rounded-sm text-accent-content hover:underline" @if ($path->isEmpty()) aria-current="page" @endif>{{ __('Files') }}</button></li>
                @foreach ($path as $step)
                    <li class="flex min-w-0 items-center gap-1.5"><span aria-hidden="true">/</span><button type="button" wire:click="open({{ $step->id }})" class="cursor-pointer truncate rounded-sm text-accent-content hover:underline" @if ($loop->last) aria-current="page" @endif>{{ $step->name }}</button></li>
                @endforeach
            </ol>
        </nav>

        <div class="min-h-48 p-3" wire:loading.class="opacity-60">
            @if ($tree)
                @if ($tree['folders']->isEmpty() && $tree['files']->isEmpty())
                    <p class="py-12 text-center text-muted">{{ __('Nothing here yet. Add files or create a folder.') }}</p>
                @endif
                @include('livewire.my.private-file-tree', ['inside' => 0])
            @elseif ($items->isEmpty())
                <p class="py-12 text-center text-muted">{{ __('Nothing here yet. Add files or create a folder.') }}</p>
            @elseif ($display === 'icons')
                <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                    @foreach ($items as [$kindOf, $item])
                        <li wire:key="{{ $kindOf }}-{{ $item->id }}" class="relative flex flex-col items-center gap-2 rounded-md border border-line p-3 text-center text-sm hover:bg-sunk">
                            <flux:icon :name="$kindOf === 'folder' ? 'folder' : $icon($item->mime)" class="size-12 text-muted" aria-hidden="true" />
                            @if ($kindOf === 'folder')
                                <button type="button" wire:click="open({{ $item->id }})" class="line-clamp-2 cursor-pointer rounded-sm wrap-anywhere text-accent-content hover:underline"><span class="sr-only">{{ __('Folder') }} </span>{{ $item->name }}</button>
                            @else
                                <a href="{{ route('files.show', $item) }}" target="_blank" class="line-clamp-2 wrap-anywhere text-accent-content hover:underline">{{ $item->name }}</a>
                            @endif
                            <div class="absolute end-1 top-1">@include('livewire.my.private-file-menu')</div>
                        </li>
                    @endforeach
                </ul>
            @else
                <x-table :aria-label="__('Files')">
                    <x-slot:head>
                        <th scope="col">{{ __('Name') }}</th>
                        <th scope="col">{{ __('Last changed') }}</th>
                        <th scope="col">{{ __('Size') }}</th>
                        <th scope="col">{{ __('Type') }}</th>
                        <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
                    </x-slot:head>
                    @foreach ($items as [$kindOf, $item])
                        <tr wire:key="{{ $kindOf }}-{{ $item->id }}">
                            <th scope="row" class="text-start font-normal">
                                <span class="flex items-center gap-2">
                                    <flux:icon :name="$kindOf === 'folder' ? 'folder' : $icon($item->mime)" variant="mini" class="shrink-0 text-muted" aria-hidden="true" />
                                    @if ($kindOf === 'folder')
                                        <button type="button" wire:click="open({{ $item->id }})" class="cursor-pointer rounded-sm text-start wrap-anywhere text-accent-content hover:underline">{{ $item->name }}</button>
                                    @else
                                        <a href="{{ route('files.show', $item) }}" target="_blank" class="wrap-anywhere text-accent-content hover:underline">{{ $item->name }}</a>
                                    @endif
                                </span>
                            </th>
                            <td><x-datetime :value="$item->updated_at" /></td>
                            <td class="tabular-nums">{{ $kindOf === 'folder' ? '-' : $size($item->size) }}</td>
                            <td>{{ $kindOf === 'folder' ? __('Folder') : Str::upper(pathinfo($item->name, PATHINFO_EXTENSION)) }}</td>
                            <td>@include('livewire.my.private-file-menu')</td>
                        </tr>
                    @endforeach
                </x-table>
            @endif
        </div>
    </div>
    @foreach ($errors->get('uploads') as $message)
        <flux:error :$message />
    @endforeach
    <p class="mt-2 text-sm text-muted">{{ __('Up to :file MB for each file. You use :used of :total MB.', ['file' => \App\Settings\Settings::get('max_upload_mb'), 'used' => $used ? $size($used) : '0', 'total' => \App\Personal\PrivateFiles::QUOTA_MB]) }}</p>

    @foreach (['create' => ['createFolder', __('Create folder'), __('Create')], 'rename' => ['rename', __('Rename'), __('Rename')]] as $action => [$method, $heading, $button])
        <flux:modal name="files-{{ $action }}" class="w-full max-w-md" :aria-label="$heading">
            <form wire:submit="{{ $method }}" class="flex flex-col gap-5">
                <h2 class="pe-8 text-xl font-bold">{{ $heading }}</h2>
                <flux:input wire:model="name" :label="__('Name')" maxlength="100" required />
                <div class="flex justify-end gap-2">
                    <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ $button }}</flux:button>
                </div>
            </form>
        </flux:modal>
    @endforeach
    <flux:modal name="files-move" class="w-full max-w-md" :aria-label="__('Move')">
        <form wire:submit="move" class="flex flex-col gap-5">
            <h2 class="pe-8 text-xl font-bold wrap-anywhere">{{ __('Move :name', ['name' => $name]) }}</h2>
            <flux:select wire:model="target" :label="__('To folder')">
                <option value="">{{ __('Files') }}</option>
                @foreach ($targets as $id => $label)
                    <option value="{{ $id }}">{{ $label }}</option>
                @endforeach
            </flux:select>
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Move') }}</flux:button>
            </div>
        </form>
    </flux:modal>
    <flux:modal name="files-delete" class="w-full max-w-md" :aria-label="__('Delete')">
        <div class="flex flex-col gap-5">
            <h2 class="pe-8 text-xl font-bold">{{ __('Delete') }}</h2>
            <p class="wrap-anywhere">{{ $kind === 'folder' ? __('Delete ":name" and everything in it? This cannot be undone.', ['name' => $name]) : __('Delete ":name"? This cannot be undone.', ['name' => $name]) }}</p>
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button variant="danger" wire:click="delete">{{ __('Delete') }}</flux:button>
            </div>
        </div>
    </flux:modal>
</div>
