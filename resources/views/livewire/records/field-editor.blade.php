<div class="space-y-6">
    @include('livewire.resources.activity-header', ['here' => __('Fields')])

    <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="text-2xl/7 font-bold">{{ __('Fields') }}</h2>
        <flux:dropdown position="bottom" align="end">
            <flux:button variant="primary" icon="plus">{{ __('Create a field') }}</flux:button>
            <flux:menu>
                @foreach ($types as $key => $kind)
                    <flux:menu.item :icon="$kind['icon']" wire:click="addField('{{ $key }}')">{{ $kind['label'] }}</flux:menu.item>
                @endforeach
            </flux:menu>
        </flux:dropdown>
    </div>

    @if ($fields->isEmpty())
        <x-card>
            <x-empty-state icon="circle-stack" :title="__('No fields yet')">
                {{ __('Create the first field above, or start from a ready-made set.') }}
                <x-slot:actions>
                    <flux:button :href="route('records.presets', $activity)" wire:navigate>{{ __('Use a preset') }}</flux:button>
                </x-slot:actions>
            </x-empty-state>
        </x-card>
    @else
        <x-table :aria-label="__('Fields')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ __('Type') }}</th>
                <th scope="col">{{ __('Required') }}</th>
                <th scope="col">{{ __('Actions') }}</th>
            </x-slot:head>
            @foreach ($fields as $field)
                <tr wire:key="field-{{ $field->id }}">
                    <th scope="row" class="min-w-24 wrap-anywhere">
                        {{ $field->name }}
                        @if ($field->description)
                            <span class="block text-sm font-normal text-muted">{{ $field->description }}</span>
                        @endif
                    </th>
                    <td>{{ $types[$field->type]['label'] ?? $field->type }}</td>
                    <td>{{ $field->is_required ? __('Yes') : __('No') }}</td>
                    <td>
                        <div class="flex gap-1">
                            <flux:button size="sm" variant="ghost" icon="arrow-up" wire:click="moveField({{ $field->id }}, -1)" :disabled="$loop->first" :aria-label="__('Move :name up', ['name' => $field->name])" />
                            <flux:button size="sm" variant="ghost" icon="arrow-down" wire:click="moveField({{ $field->id }}, 1)" :disabled="$loop->last" :aria-label="__('Move :name down', ['name' => $field->name])" />
                            <flux:button size="sm" variant="ghost" icon="pencil" wire:click="editField({{ $field->id }})" :aria-label="__('Edit :name', ['name' => $field->name])" />
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="removeField({{ $field->id }})" wire:confirm="{{ __('Delete the field :name? Its answers disappear from every entry.', ['name' => $field->name]) }}" :aria-label="__('Delete :name', ['name' => $field->name])" />
                        </div>
                    </td>
                </tr>
            @endforeach
        </x-table>

        <form wire:submit="saveSorting" class="flex flex-wrap items-end gap-4">
            <div class="min-w-0 flex-1 basis-48">
                <flux:select wire:model="sort_by" :label="__('Default sort field')">@include('livewire.records.sort-options')</flux:select>
            </div>
            <div class="min-w-0 flex-1 basis-32">
                <flux:select wire:model="sort_order" :label="__('Order')">
                    <flux:select.option value="asc">{{ __('Ascending') }}</flux:select.option>
                    <flux:select.option value="desc">{{ __('Descending') }}</flux:select.option>
                </flux:select>
            </div>
            <flux:button type="submit">{{ __('Save') }}</flux:button>
        </form>
    @endif

    <flux:modal name="record-field" class="w-full max-w-lg">
        <form wire:submit="saveField" class="space-y-5">
            <flux:heading level="2" size="lg">{{ $editing ? __('Edit field') : __('New field') }}: {{ $types[$type]['label'] ?? '' }}</flux:heading>
            <flux:input wire:model="name" :label="__('Field name')" maxlength="100" required autofocus />
            <flux:input wire:model="description" :label="__('Field description')" :description:trailing="__('Shown on the form as help.')" maxlength="255" />
            @if (in_array($type, App\Records\Fields::CHOICES, true))
                <flux:textarea wire:model="choices" :label="__('Choices, one on each line')" rows="5" />
            @endif
            <flux:checkbox wire:model="is_required" :label="__('Required field')" />
            <div class="flex gap-2">
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
            </div>
        </form>
    </flux:modal>
</div>
