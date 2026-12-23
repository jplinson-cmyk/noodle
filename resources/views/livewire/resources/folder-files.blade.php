<div class="space-y-6">
    @include('livewire.resources.activity-header', ['here' => __('Edit files')])

    <x-card>
        <form wire:submit="addFiles" class="space-y-4">
            <flux:heading level="2" size="lg">{{ __('Add files') }}</flux:heading>
            <x-file-input :course="$activity->course" wire:model="uploads" multiple :label="__('Files')" />
            <flux:input wire:model="into" list="folder-names" maxlength="200" :label="__('Put them in this sub-folder (optional)')"
                :description="__('Write a new name to make one. Use a / for a folder inside a folder, such as Week 1/Slides.')" />
            <datalist id="folder-names">
                @foreach ($folders as $path)
                    <option value="{{ $path }}"></option>
                @endforeach
            </datalist>
            <flux:button type="submit" variant="primary" wire:loading.attr="disabled" wire:target="uploads, addFiles">{{ __('Add') }}</flux:button>
        </form>
    </x-card>

    @if ($files->isEmpty())
        <x-empty-state icon="folder-open" :title="__('This folder is empty')" />
    @else
        <x-table :aria-label="__('Files in this folder')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ __('Sub-folder') }}</th>
                <th scope="col">{{ __('Size') }}</th>
                <th scope="col">{{ __('Added') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($files as $file)
                <tr wire:key="file-{{ $file->id }}">
                    @if ($editing === $file->id)
                        <td colspan="5">
                            <form wire:submit="saveFile" class="grid items-end gap-4 sm:grid-cols-[1fr_1fr_auto]">
                                <flux:input wire:model="name" :label="__('Name, without the ending .:type', ['type' => Str::lower($file->typeLabel())])" maxlength="200" required autofocus />
                                <flux:input wire:model="folder" list="folder-names" :label="__('Sub-folder')" maxlength="200" />
                                <div class="flex gap-2">
                                    <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
                                    <flux:button wire:click="cancelEdit">{{ __('Cancel') }}</flux:button>
                                </div>
                            </form>
                        </td>
                    @else
                        <th scope="row"><a href="{{ route('files.show', $file) }}" target="_blank" class="wrap-anywhere text-accent-content underline-offset-4 hover:underline">{{ $file->name }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a></th>
                        <td class="wrap-anywhere">{{ $file->folder ?? '-' }}</td>
                        <td class="whitespace-nowrap">{{ $file->sizeLabel() }}</td>
                        <td class="whitespace-nowrap"><x-datetime :value="$file->created_at" /></td>
                        <td>
                            <div class="flex justify-end gap-1">
                                <flux:button size="sm" variant="ghost" icon="pencil" wire:click="editFile({{ $file->id }})" :aria-label="__('Rename or move :name', ['name' => $file->name])" />
                                <flux:button size="sm" variant="ghost" icon="trash" wire:click="removeFile({{ $file->id }})"
                                    wire:confirm="{{ __('Delete :name? This cannot be undone.', ['name' => $file->name]) }}" :aria-label="__('Delete :name', ['name' => $file->name])" />
                            </div>
                        </td>
                    @endif
                </tr>
            @endforeach
        </x-table>
    @endif

    <flux:button :href="route('activities.show', $activity)" wire:navigate>{{ __('Back to the folder') }}</flux:button>
</div>
