<div>
    <x-page-header
        :title="__('Calendar preferences')"
        :breadcrumbs="[['label' => __('Preferences'), 'url' => route('preferences')], ['label' => __('Calendar preferences'), 'url' => null]]"
    />
    <form wire:submit="save" class="flex max-w-3xl flex-col gap-5">
        <x-form-row :label="__('Time display format')" for="time_format">
            <flux:select wire:model="time_format" id="time_format">
                <option value="default">{{ __('Default') }}</option>
                <option value="12">{{ __('12-hour (am/pm)') }}</option>
                <option value="24">{{ __('24-hour') }}</option>
            </flux:select>
            <flux:error name="time_format" />
        </x-form-row>
        <x-form-row :label="__('First day of the week')" for="first_day">
            <flux:select wire:model="first_day" id="first_day">
                <option value="default">{{ __('Default') }}</option>
                @foreach ($days as $number => $label)
                    <option value="{{ $number }}">{{ $label }}</option>
                @endforeach
            </flux:select>
            <flux:error name="first_day" />
        </x-form-row>
        <x-form-row :label="__('Maximum upcoming events')" for="max_events">
            <flux:input type="number" min="1" max="20" wire:model="max_events" id="max_events" class="max-w-32" />
            <flux:error name="max_events" />
        </x-form-row>
        <x-form-row :label="__('Upcoming events look-ahead (days)')" for="lookahead">
            <flux:input type="number" min="1" max="365" wire:model="lookahead" id="lookahead" class="max-w-32" />
            <flux:error name="lookahead" />
        </x-form-row>
        <flux:checkbox wire:model="remember" :label="__('Remember which kinds of event I hide')" />
        <div class="flex gap-2">
            <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
            <flux:button :href="route('preferences')" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
