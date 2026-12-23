{{-- Inputs for extra profile fields. Needs $fields and a component with a public array $custom. $locks: locked fields cannot be changed. --}}
@foreach ($fields as $field)
    @php
        $model = 'custom.'.$field->shortname;
        $disabled = ($locks ?? false) && $field->locked;
        $needed = ($locks ?? false) && $field->required;
    @endphp
    <div wire:key="custom-{{ $field->id }}">
        @switch ($field->type)
            @case ('checkbox')
                <flux:checkbox wire:model="{{ $model }}" :label="$field->name" :disabled="$disabled" />
                <flux:error :name="$model" />
                @break
            @case ('textarea')
                <flux:textarea wire:model="{{ $model }}" :label="$field->name" rows="4" maxlength="5000" :disabled="$disabled" :required="$needed" />
                @break
            @case ('menu')
                <flux:select wire:model="{{ $model }}" :label="$field->name" :disabled="$disabled" :required="$needed">
                    <option value="">{{ __('Choose') }}</option>
                    @foreach ($field->options ?? [] as $option)
                        <option value="{{ $option }}">{{ $option }}</option>
                    @endforeach
                </flux:select>
                @break
            @default
                <flux:input wire:model="{{ $model }}" :type="$field->type === 'date' ? 'date' : 'text'" :label="$field->name" maxlength="255" :disabled="$disabled" :required="$needed" />
        @endswitch
    </div>
@endforeach
