<div>
    @include('livewire.activities.header', ['heading' => __('Categories')])

    <form wire:submit="add" class="mb-6 flex flex-wrap items-end gap-2">
        <flux:input wire:model="name" :label="__('New category')" maxlength="100" class="max-w-sm" />
        <flux:button type="submit" variant="primary">{{ __('Add category') }}</flux:button>
    </form>

    @if ($categories->isEmpty())
        <x-empty-state icon="tag" :title="__('No categories yet')" />
    @else
        <x-table :aria-label="__('Categories')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ __('Entries') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($categories as $category)
                <tr wire:key="category-{{ $category->id }}">
                    @if ($editing === $category->id)
                        <td colspan="3">
                            <form wire:submit="rename" class="flex flex-wrap items-end gap-2">
                                <flux:input wire:model="newName" :label="__('Name')" maxlength="100" class="max-w-sm" autofocus />
                                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
                                <flux:button wire:click="edit(null)">{{ __('Cancel') }}</flux:button>
                            </form>
                        </td>
                    @else
                        <th scope="row" class="wrap-anywhere">{{ $category->name }}</th>
                        <td>{{ $category->entries_count }}</td>
                        <td>
                            <flux:button size="sm" variant="ghost" icon="pencil" wire:click="edit({{ $category->id }})" :aria-label="__('Rename :name', ['name' => $category->name])" />
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $category->id }})" wire:confirm="{{ __('Delete this category? Its entries stay in the glossary.') }}" :aria-label="__('Delete :name', ['name' => $category->name])" />
                        </td>
                    @endif
                </tr>
            @endforeach
        </x-table>
    @endif
</div>
