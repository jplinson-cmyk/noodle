<div>
    <x-page-header
        :title="__('Imported calendars')"
        :breadcrumbs="[['label' => __('Calendar'), 'url' => route('calendar')], ['label' => __('Imported calendars'), 'url' => null]]"
    >
        <x-slot:actions>
            <flux:button :href="route('calendar.export')" wire:navigate>{{ __('Export calendar') }}</flux:button>
        </x-slot:actions>
    </x-page-header>

    @if ($subscriptions->isEmpty())
        <p class="mb-6 text-muted">{{ __('No imported calendars yet.') }}</p>
    @else
        <x-table :aria-label="__('Imported calendars')">
            <x-slot:head>
                <th scope="col">{{ __('Calendar') }}</th>
                <th scope="col">{{ __('Kind of event') }}</th>
                <th scope="col">{{ __('Events') }}</th>
                <th scope="col">{{ __('Last updated') }}</th>
                <th scope="col">{{ __('Updates') }}</th>
                <th scope="col"><span class="sr-only">{{ __('Actions') }}</span></th>
            </x-slot:head>
            @foreach ($subscriptions as $one)
                <tr wire:key="calendar-{{ $one->id }}">
                    <th scope="row" class="text-start font-normal wrap-anywhere">{{ $one->name }}</th>
                    <td>{{ $one->course?->title ?? ($types[$one->type] ?? $one->type) }}</td>
                    <td class="tabular-nums">{{ $one->events_count }}</td>
                    <td>@if ($one->last_synced_at)<x-datetime :value="$one->last_synced_at" />@else {{ __('Never') }} @endif</td>
                    <td>{{ $intervals[$one->interval_minutes] ?? '' }}</td>
                    <td>
                        <div class="flex gap-2">
                            @if ($one->url)
                                <flux:button size="sm" wire:click="fetchAgain({{ $one->id }})">{{ __('Update now') }}<span class="sr-only">: {{ $one->name }}</span></flux:button>
                            @endif
                            <flux:button size="sm" wire:click="remove({{ $one->id }})" wire:confirm="{{ __('Remove this calendar and all its events?') }}">{{ __('Remove') }}<span class="sr-only">: {{ $one->name }}</span></flux:button>
                        </div>
                    </td>
                </tr>
            @endforeach
        </x-table>
    @endif

    <h2 class="mt-8 mb-4 text-xl font-bold">{{ __('Import a calendar') }}</h2>
    <form wire:submit="add" class="flex max-w-3xl flex-col gap-5">
        <flux:input wire:model="name" :label="__('Calendar name')" maxlength="200" required />
        <flux:radio.group wire:model.live="from" :label="__('Import from')">
            <flux:radio value="url" :label="__('Calendar URL')" />
            <flux:radio value="file" :label="__('Calendar file (.ics)')" />
        </flux:radio.group>
        @if ($from === 'url')
            <flux:input wire:model="source" type="url" :label="__('Calendar URL')" placeholder="https://" maxlength="2048" required />
            <flux:select wire:model="interval" :label="__('Update how often')">
                @foreach ($intervals as $minutes => $label)
                    <option value="{{ $minutes }}">{{ $label }}</option>
                @endforeach
            </flux:select>
        @else
            <x-file-input :label="__('Calendar file (.ics)')" wire:model="file" accept=".ics,.ical,text/calendar" :description="__('Up to 2 MB.')" />
            <flux:error name="source" />
        @endif
        <flux:select wire:model.live="type" :label="__('Kind of event')">
            @foreach ($types as $value => $label)
                <option value="{{ $value }}">{{ $label }}</option>
            @endforeach
        </flux:select>
        @if ($type === 'course')
            <flux:select wire:model="course_id" :label="__('Course')">
                <option value="">{{ __('Choose a course') }}</option>
                @foreach ($courses as $id => $title)
                    <option value="{{ $id }}">{{ $title }}</option>
                @endforeach
            </flux:select>
        @endif
        <div><flux:button type="submit" variant="primary">{{ __('Import calendar') }}</flux:button></div>
    </form>
</div>
