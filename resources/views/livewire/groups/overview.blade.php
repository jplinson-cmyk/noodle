<div class="space-y-4">
    @include('livewire.groups.header', ['title' => __('Overview')])

    <div class="grid gap-4 sm:grid-cols-2">
        <flux:select wire:model.live="grouping" :label="__('Grouping')">
            <option value="">{{ __('All') }}</option>
            @foreach ($groupings as $option)
                <option value="{{ $option->id }}">{{ $option->name }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="group" :label="__('Group')">
            <option value="">{{ __('All') }}</option>
            @foreach ($allGroups as $option)
                <option value="{{ $option->id }}">{{ $option->name }}</option>
            @endforeach
        </flux:select>
    </div>

    <x-table :aria-label="__('Groups overview')">
        <x-slot:head>
            <th scope="col">{{ __('Groups (:count)', ['count' => $groups->count()]) }}</th>
            <th scope="col">{{ __('Groupings') }}</th>
            <th scope="col">{{ __('Group members') }}</th>
            <th scope="col">{{ __('User count') }}</th>
        </x-slot:head>
        @foreach ($groups as $row)
            <tr wire:key="overview-{{ $row->id }}">
                <th scope="row">{{ $row->name }}</th>
                <td>{{ $row->groupings->pluck('name')->join(', ') ?: __('No grouping') }}</td>
                <td>{{ $row->members->pluck('name')->join(', ') ?: '-' }}</td>
                <td>{{ $row->members->count() }}</td>
            </tr>
        @endforeach
        @if ($without)
            <tr>
                <th scope="row">{{ __('No group') }}</th>
                <td>-</td>
                <td>{{ $without->pluck('name')->join(', ') ?: '-' }}</td>
                <td>{{ $without->count() }}</td>
            </tr>
        @endif
    </x-table>
</div>
