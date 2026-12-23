<div class="space-y-4">
    @include('livewire.reports.header')

    <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        @include('livewire.reports.group-menu')
        <flux:select wire:model.live="person" :label="__('User')">
            <option value="">{{ __('All participants') }}</option>
            @foreach ($people as $option)
                <option value="{{ $option->id }}">{{ $option->name }}</option>
            @endforeach
        </flux:select>
        <flux:input type="date" wire:model.live="day" :label="__('Day')" />
        <flux:select wire:model.live="activityId" :label="__('Activity')">
            <option value="">{{ __('All activities') }}</option>
            @foreach ($activities as $option)
                <option value="{{ $option->id }}">{{ $option->title }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="action" :label="__('Actions')">
            <option value="">{{ __('All actions') }}</option>
            @foreach (App\People\CourseLog::ACTIONS as $value => $label)
                <option value="{{ $value }}">{{ __($label) }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="level" :label="__('Education level')">
            <option value="">{{ __('All events') }}</option>
            @foreach (App\People\CourseLog::LEVELS as $value => $label)
                <option value="{{ $value }}">{{ __($label) }}</option>
            @endforeach
        </flux:select>
        <flux:select wire:model.live="origin" :label="__('Origin')">
            <option value="">{{ __('All sources') }}</option>
            @foreach (App\People\CourseLog::ORIGINS as $value => $label)
                <option value="{{ $value }}">{{ __($label) }}</option>
            @endforeach
        </flux:select>
    </div>

    @if ($leftOut)
        <p class="text-sm text-muted">{{ __('Work and marks of assignments that hide names for marking are left out of a list about one person or group.') }}</p>
    @endif

    @if ($rows === [])
        <x-empty-state icon="clipboard-document-list" :title="__('Nothing in the log for this choice')" />
    @else
        @include('livewire.reports.log-table')

        <flux:pagination :paginator="$events" />

        <flux:select :label="__('Download table data as')" x-on:change="$event.target.value && $wire.download($event.target.value); $event.target.value = ''" class="max-w-xs">
            <option value="">{{ __('Choose...') }}</option>
            @foreach (App\People\Download::FORMATS as $value => $label)
                <option value="{{ $value }}">{{ __($label) }}</option>
            @endforeach
        </flux:select>
    @endif
</div>
