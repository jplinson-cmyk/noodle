<div>
    <x-page-header :title="__('Logs')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Reports'), 'url' => route('admin.index', ['tab' => 'reports'])],
        ['label' => __('Logs'), 'url' => null],
    ]">
        {{ __('Who did what, newest first. Entries cannot be changed.') }}
        <x-slot:actions>
            {{-- A plain link: the file has every matching entry, not only this page. --}}
            <flux:button icon="arrow-down-tray" :href="route('admin.audit.export', $filters)">{{ __('Download CSV') }}</flux:button>
        </x-slot:actions>
    </x-page-header>

    <div class="mb-6 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <flux:input type="search" wire:model.live.debounce.300ms="person" :label="__('Person')" :placeholder="__('Name or email')" />
        <flux:input type="search" wire:model.live.debounce.300ms="course" :label="__('Course')" :placeholder="__('Title or code')" />
        <flux:select wire:model.live="event" :label="__('Event')">
            <option value="">{{ __('All events') }}</option>
            @foreach ($names as $name)
                <option value="{{ $name }}">{{ \App\Audit\Events::name($name) }}</option>
            @endforeach
        </flux:select>
        <flux:input type="date" wire:model.live="from" :label="__('From')" />
        <flux:input type="date" wire:model.live="to" :label="__('To')" />
    </div>

    @if ($filters !== [])
        <flux:button size="sm" wire:click="clear" class="mb-4">{{ __('Clear filters') }}</flux:button>
    @endif

    @if ($events->isEmpty())
        <x-empty-state icon="clipboard-document-list" :title="__('No events match')">{{ __('Try fewer filters or other dates.') }}</x-empty-state>
    @else
        <x-table :aria-label="__('Logs')">
            <x-slot:head>
                <th scope="col">{{ __('Time') }}</th>
                <th scope="col">{{ __('Who') }}</th>
                <th scope="col">{{ __('Affected people') }}</th>
                <th scope="col">{{ __('Event') }}</th>
                <th scope="col">{{ __('Record') }}</th>
                <th scope="col">{{ __('Course') }}</th>
                <th scope="col">{{ __('Details') }}</th>
                <th scope="col">{{ __('IP address') }}</th>
            </x-slot:head>
            @foreach ($events as $entry)
                <tr wire:key="event-{{ $entry->id }}">
                    <td class="whitespace-nowrap"><x-datetime :value="$entry->created_at" /></td>
                    <td>{{ $entry->user?->name ?? __('System') }}</td>
                    <td>{{ $about[$entry->id]['affected'] ?? '–' }}</td>
                    <td>{{ \App\Audit\Events::name($entry->name) }}</td>
                    <td>{{ \App\Audit\Events::subject($entry, $about[$entry->id]['activity']) ?? '–' }}</td>
                    <td>{{ $entry->course?->title ?? '–' }}</td>
                    <td class="wrap-anywhere">
                        @foreach (\App\Audit\Events::details($entry) as $line)
                            <span class="block">{{ $line }}</span>
                        @endforeach
                    </td>
                    <td class="whitespace-nowrap">{{ $entry->ip_address ?? '–' }}</td>
                </tr>
            @endforeach
        </x-table>

        <flux:pagination :paginator="$events" class="mt-4" />
    @endif
</div>
