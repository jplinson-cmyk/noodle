<div>
    <x-page-header :title="__('Activity types')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Plugins'), 'url' => route('admin.index', ['tab' => 'plugins'])],
        ['label' => __('Activity types'), 'url' => null],
    ]">
        {{ __(':on of :all are on. Switch one off to keep it out of the list teachers choose from. Activities already in courses keep working.', ['on' => $count, 'all' => $types->count()]) }}
    </x-page-header>

    <x-table :aria-label="__('Activity types')">
        <x-slot:head>
            <th scope="col">{{ __('Name') }}</th>
            <th scope="col">{{ __('Kind') }}</th>
            <th scope="col">{{ __('In use') }}</th>
            <th scope="col">{{ __('On') }}</th>
        </x-slot:head>
        @foreach ($types as $key => $type)
            <tr wire:key="type-{{ $key }}">
                <th scope="row">
                    <span class="flex items-center gap-3">
                        <x-activity-icon :$type :size="32" />
                        <span>{{ $type->label() }}<span class="block text-sm font-normal text-muted">{{ $key }}</span></span>
                    </span>
                </th>
                <td>{{ __(ucfirst($type->category())) }}</td>
                <td>{{ $used[$key] ?? 0 }}</td>
                <td>
                    <flux:switch wire:model.live="enabled.{{ $key }}" :aria-label="__('Teachers can add :type', ['type' => $type->label()])" />
                </td>
            </tr>
        @endforeach
    </x-table>
</div>
