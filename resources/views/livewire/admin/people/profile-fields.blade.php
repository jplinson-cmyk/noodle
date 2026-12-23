<div>
    <x-page-header :title="__('User profile fields')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Users'), 'url' => route('admin.index', ['tab' => 'users'])],
        ['label' => __('User profile fields'), 'url' => null],
    ]">
        {{ __('Extra questions about each person, such as a student number or a house.') }}
        <x-slot:actions><flux:button variant="primary" icon="plus" wire:click="open">{{ __('Create a new profile field') }}</flux:button></x-slot:actions>
    </x-page-header>

    @if ($fields->isEmpty())
        <x-empty-state icon="identification" :title="__('No extra fields yet')" />
    @else
        <x-table :aria-label="__('User profile fields')">
            <x-slot:head>
                <th scope="col">{{ __('Name') }}</th>
                <th scope="col">{{ __('Type') }}</th>
                <th scope="col" class="max-sm:hidden">{{ __('Who sees it') }}</th>
                <th scope="col" class="max-sm:hidden">{{ __('Answers') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($fields as $field)
                <tr wire:key="field-{{ $field->id }}">
                    <th scope="row">
                        {{ $field->name }}
                        @if ($field->required)<x-badge tone="info">{{ __('Required') }}</x-badge>@endif
                        @if ($field->locked)<x-badge>{{ __('Locked') }}</x-badge>@endif
                        @if ($field->unique_values)<x-badge>{{ __('Unique') }}</x-badge>@endif
                        @if ($field->on_signup)<x-badge>{{ __('At registration') }}</x-badge>@endif
                        <span class="block text-sm font-normal text-muted">{{ $field->shortname }}</span>
                    </th>
                    <td>{{ __(\App\Models\ProfileField::TYPES[$field->type]) }}</td>
                    <td class="max-sm:hidden">{{ __(\App\Models\ProfileField::VISIBILITIES[$field->visibility]) }}</td>
                    <td class="max-sm:hidden">{{ $field->values_count }}</td>
                    <td class="whitespace-nowrap">
                        <flux:button size="sm" variant="ghost" icon="arrow-up" wire:click="moveUp({{ $field->id }})" :disabled="$loop->first" :aria-label="__('Move :name up', ['name' => $field->name])" />
                        <flux:button size="sm" variant="ghost" icon="arrow-down" wire:click="moveDown({{ $field->id }})" :disabled="$loop->last" :aria-label="__('Move :name down', ['name' => $field->name])" />
                        <flux:button size="sm" variant="ghost" icon="pencil-square" wire:click="open({{ $field->id }})" :aria-label="__('Edit :name', ['name' => $field->name])" />
                        <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $field->id }})" wire:confirm="{{ __('Delete :name and :count answers? This cannot be undone.', ['name' => $field->name, 'count' => $field->values_count]) }}" :aria-label="__('Delete :name', ['name' => $field->name])" />
                    </td>
                </tr>
            @endforeach
        </x-table>
    @endif

    <flux:modal name="profile-field" class="w-full max-w-lg" :aria-label="__('Profile field')">
        <form wire:submit="save" class="flex flex-col gap-4">
            <h2 class="text-lg font-bold">{{ $editing ? __('Edit profile field') : __('Create a new profile field') }}</h2>
            <flux:input wire:model="name" :label="__('Name')" required maxlength="150" />
            <flux:input wire:model="shortname" :label="__('Short name')" :description="__('Used in upload files, such as student_number.')" required maxlength="50" autocapitalize="none" />
            <flux:select wire:model.live="type" :label="__('Type')" :disabled="$editing !== null" :description="$editing ? __('The type cannot change once the field exists.') : null">
                @foreach (\App\Models\ProfileField::TYPES as $value => $label)
                    <option value="{{ $value }}">{{ __($label) }}</option>
                @endforeach
            </flux:select>
            @if ($type === 'menu')
                <flux:textarea wire:model="options" :label="__('Choices')" :description="__('One on each line.')" rows="5" required maxlength="5000" />
            @endif
            <flux:select wire:model="visibility" :label="__('Who sees it')">
                @foreach (\App\Models\ProfileField::VISIBILITIES as $value => $label)
                    <option value="{{ $value }}">{{ __($label) }}</option>
                @endforeach
            </flux:select>
            @if ($type === 'checkbox')
                <flux:select wire:model="defaultValue" :label="__('Default')">
                    <option value="">{{ __('Not ticked') }}</option>
                    <option value="1">{{ __('Ticked') }}</option>
                </flux:select>
            @else
                <flux:input wire:model="defaultValue" :type="$type === 'date' ? 'date' : 'text'" :label="__('Default')" :description="__('Optional. Already filled in when the person has not answered.')" maxlength="255" />
            @endif
            <flux:checkbox wire:model="required" :label="__('Required')" :description="__('People fill it in before they can go on using the site.')" />
            <flux:checkbox wire:model="locked" :label="__('Locked')" :description="__('Only administrators can change the answer.')" />
            <flux:checkbox wire:model="onSignup" :label="__('Ask at registration')" :description="__('Shown on the page where people make their own account.')" />
            @if (in_array($type, \App\Models\ProfileField::UNIQUE_TYPES, true))
                <flux:checkbox wire:model="uniqueValues" :label="__('Every answer is different')" :description="__('Two people cannot give the same answer, such as a student number. The default is not used.')" />
            @endif
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            </div>
        </form>
    </flux:modal>
</div>
