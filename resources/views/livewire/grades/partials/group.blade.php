@if ($groups->isNotEmpty())
    <flux:select wire:model.live="group" :label="__('Group')" class="max-w-xs">
        <option value="">{{ __('All participants') }}</option>
        @foreach ($groups as $option)
            <option value="{{ $option->id }}">{{ $option->name }}</option>
        @endforeach
    </flux:select>
@endif
