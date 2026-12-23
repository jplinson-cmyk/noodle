<div class="space-y-6" x-data x-on:entry-saved.window="window.scrollTo(0, 0); $nextTick(() => $refs.heading.focus())">
    @include('livewire.resources.activity-header', ['here' => $record ? __('Edit entry') : __('Add entry')])

    <form wire:submit="save" class="space-y-6">
        <x-card class="space-y-6">
            <h2 x-ref="heading" tabindex="-1" class="text-xl/6 font-bold text-ink">{{ $record ? __('Edit entry') : __('Add entry') }}</h2>

            @error('values')
                <x-alert tone="danger" role="alert">{{ $message }}</x-alert>
            @enderror

            @if ($groups->count() > 1 || ($staff && $groups->isNotEmpty()))
                <flux:select wire:model="group" :label="__('Group')">
                    <flux:select.option value="">{{ $staff ? __('Everyone') : __('Choose…') }}</flux:select.option>
                    @foreach ($groups as $choice)
                        <flux:select.option :value="(string) $choice->id">{{ $choice->name }}</flux:select.option>
                    @endforeach
                </flux:select>
            @endif

            @foreach ($fields as $field)
                <div wire:key="field-{{ $field->id }}">
                    @include('livewire.records.field-input')
                </div>
            @endforeach
        </x-card>

        <div class="flex flex-wrap gap-2">
            <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            @unless ($record)
                <flux:button wire:click="save(true)">{{ __('Save and add another') }}</flux:button>
            @endunless
            <flux:button :href="$record ? route('records.entry', [$activity, $record->id]) : route('activities.show', $activity)" wire:navigate>{{ __('Cancel') }}</flux:button>
        </div>
    </form>
</div>
