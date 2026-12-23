<div class="space-y-4">
    @if ($course)
        @include('livewire.grades.partials.header')
        @include('livewire.grades.partials.menu')
    @else
        <x-page-header :title="__('Grade letters')" :breadcrumbs="[['label' => __('Site administration'), 'url' => route('admin.index')], ['label' => __('Grades'), 'url' => route('admin.index', ['tab' => 'grades'])], ['label' => __('Grade letters'), 'url' => null]]">
            {{ __('Courses use these letters unless they set their own.') }}
        </x-page-header>
    @endif

    <form wire:submit="save" class="max-w-2xl space-y-4">
        @if ($course)
            <flux:checkbox wire:model.live="own" :label="__('Use different letters in this course')" />
        @endif

        @error('rows')<x-alert tone="danger" role="alert">{{ $message }}</x-alert>@enderror

        <x-table :aria-label="__('Grade letters')">
            <x-slot:head>
                <th scope="col">{{ __('Letter') }}</th>
                <th scope="col">{{ __('From (%)') }}</th>
                @if ($own)<th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>@endif
            </x-slot:head>
            @foreach ($rows as $index => $row)
                <tr wire:key="row-{{ $index }}">
                    @if ($own)
                        <td>
                            <flux:input wire:model="rows.{{ $index }}.letter" maxlength="20" class="max-w-32" :aria-label="__('Letter :number', ['number' => $index + 1])" />
                            <flux:error name="rows.{{ $index }}.letter" />
                        </td>
                        <td>
                            <flux:input wire:model="rows.{{ $index }}.lower" inputmode="decimal" class="max-w-32" :aria-label="__('Lowest percentage for letter :number', ['number' => $index + 1])" />
                            <flux:error name="rows.{{ $index }}.lower" />
                        </td>
                        <td><flux:button size="sm" variant="ghost" icon="trash" wire:click="removeRow({{ $index }})" :aria-label="__('Remove :letter', ['letter' => $row['letter'] ?: $index + 1])" /></td>
                    @else
                        <th scope="row">{{ $row['letter'] }}</th>
                        <td class="tabular-nums">{{ $row['lower'] }}</td>
                    @endif
                </tr>
            @endforeach
        </x-table>

        <div class="flex flex-wrap justify-between gap-2">
            @if ($own)
                <flux:button icon="plus" wire:click="addRow">{{ __('Add a letter') }}</flux:button>
            @endif
            <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
        </div>
    </form>
</div>
