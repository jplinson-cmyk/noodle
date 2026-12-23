<div class="space-y-4">
    @include('livewire.groups.header', ['title' => __('Groupings')])

    @if ($groupings->isEmpty())
        <x-empty-state icon="rectangle-group" :title="__('No groupings yet')">
            {{ __('A grouping is a set of groups. Pick one in an activity to use only those groups there.') }}
        </x-empty-state>
    @else
        <x-table :aria-label="__('Groupings')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ __('Groups') }}</th>
                @can('manageGroups', $course)
                    <th scope="col">{{ __('Edit') }}</th>
                @endcan
            </x-slot:head>
            @foreach ($groupings as $grouping)
                <tr wire:key="grouping-{{ $grouping->id }}">
                    <th scope="row">{{ $grouping->name }}</th>
                    <td>{{ $grouping->groups->isEmpty() ? __('No groups') : $grouping->groups->pluck('name')->sort(SORT_NATURAL)->join(', ') }}</td>
                    @can('manageGroups', $course)
                        <td class="whitespace-nowrap">
                            <flux:button size="sm" variant="ghost" icon="cog-6-tooth" wire:click="edit({{ $grouping->id }})" :aria-label="__('Edit :name', ['name' => $grouping->name])" />
                            <flux:button size="sm" variant="ghost" icon="user-group" wire:click="chooseGroups({{ $grouping->id }})" :aria-label="__('Choose the groups in :name', ['name' => $grouping->name])" />
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="remove({{ $grouping->id }})" wire:confirm="{{ __('Delete the grouping :name? Its groups are kept.', ['name' => $grouping->name]) }}" :aria-label="__('Delete :name', ['name' => $grouping->name])" />
                        </td>
                    @endcan
                </tr>
            @endforeach
        </x-table>
    @endif

    @can('manageGroups', $course)
        <flux:button variant="primary" wire:click="edit">{{ __('Create grouping') }}</flux:button>

        <flux:modal name="grouping-form" class="w-full max-w-lg">
            <form wire:submit="save" class="space-y-6">
                <flux:heading size="lg">{{ $editId ? __('Edit grouping') : __('Create grouping') }}</flux:heading>
                <flux:input wire:model="name" :label="__('Grouping name')" maxlength="150" required />
                <flux:input wire:model="idNumber" :label="__('Grouping ID number')" maxlength="100" />
                <x-markdown-editor wire:model="description" :label="__('Grouping description')" rows="4" />
                <div class="flex justify-end gap-2">
                    <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
                </div>
            </form>
        </flux:modal>

        <flux:modal name="grouping-groups" class="w-full max-w-lg">
            <form wire:submit="saveGroups" class="space-y-6">
                <flux:heading size="lg">{{ __('Groups in :name', ['name' => $name]) }}</flux:heading>
                @if ($groups->isEmpty())
                    <p class="text-muted">{{ __('No groups yet') }}</p>
                @else
                    <flux:checkbox.group wire:model="groupIds" :label="__('Groups')">
                        @foreach ($groups as $group)
                            <flux:checkbox wire:key="choice-{{ $group->id }}" :value="$group->id" :label="$group->name" />
                        @endforeach
                    </flux:checkbox.group>
                @endif
                <div class="flex justify-end gap-2">
                    <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
                </div>
            </form>
        </flux:modal>
    @endcan
</div>
