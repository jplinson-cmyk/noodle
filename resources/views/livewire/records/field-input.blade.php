{{-- One question on the entry form. Expects $field and $record (null for a new entry). --}}
@php
    $key = App\Records\Fields::key($field);
    $label = $field->is_required ? __(':field (required)', ['field' => $field->name]) : $field->name;
@endphp
@switch ($field->type)
    @case ('textarea')
        <x-markdown-editor wire:model="values.{{ $key }}" :label="$label" :description="$field->description" rows="6" />
        @break
    @case ('menu')
        <flux:select wire:model="values.{{ $key }}" :label="$label" :description="$field->description">
            <flux:select.option value="">{{ __('Choose…') }}</flux:select.option>
            @foreach ($field->choices as $choice)
                <flux:select.option :value="$choice">{{ $choice }}</flux:select.option>
            @endforeach
        </flux:select>
        @break
    @case ('radio')
        <flux:radio.group wire:model="values.{{ $key }}" :label="$label" :description="$field->description">
            @unless ($field->is_required)
                <flux:radio value="" :label="__('No answer')" />
            @endunless
            @foreach ($field->choices as $choice)
                <flux:radio :value="$choice" :label="$choice" />
            @endforeach
        </flux:radio.group>
        @break
    @case ('multiselect')
        <div class="flex flex-col gap-2">
            <label for="{{ $key }}" class="font-medium text-ink">{{ $label }}</label>
            <p id="{{ $key }}-help" class="text-sm text-muted">{{ $field->description }} {{ __('Hold Ctrl, or Cmd on a Mac, to pick several.') }}</p>
            <select multiple id="{{ $key }}" wire:model="values.{{ $key }}" aria-describedby="{{ $key }}-help" @error("values.{$key}") aria-invalid="true" aria-errormessage="{{ $key }}-error" @enderror size="{{ min(8, max(3, count($field->choices))) }}" class="w-full rounded-lg border border-line-strong bg-surface px-2 py-1 text-ink">
                @foreach ($field->choices as $choice)
                    <option value="{{ $choice }}">{{ $choice }}</option>
                @endforeach
            </select>
            <flux:error name="values.{{ $key }}" id="{{ $key }}-error" />
        </div>
        @break
    @case ('checkbox')
        <flux:checkbox.group wire:model="values.{{ $key }}" :label="$label" :description="$field->description">
            @foreach ($field->choices as $choice)
                <flux:checkbox :value="$choice" :label="$choice" />
            @endforeach
        </flux:checkbox.group>
        @break
    @case ('picture')
    @case ('file')
        @php $file = $record?->files->find((int) $record->values->firstWhere('record_field_id', $field->id)?->value); @endphp
        <div class="space-y-2">
            <x-file-input wire:model="uploads.{{ $key }}" :label="$label" :description="$field->description" :accept="$field->type === 'picture' ? 'image/jpeg,image/png,image/gif,image/webp' : null" />
            @if ($file)
                <p class="text-sm wrap-anywhere">{{ __('Now: :name. A new file replaces it.', ['name' => $file->name]) }}</p>
                @unless ($field->is_required)
                    <flux:checkbox wire:model="cleared" :value="$key" :label="__('Remove :name', ['name' => $file->name])" />
                @endunless
            @endif
        </div>
        @break
    @default
        {{-- Not type="number": a browser hands over text in such a field as empty, so the mistake would vanish without a word. --}}
        <flux:input
            :type="match ($field->type) { 'date' => 'date', 'url' => 'url', default => 'text' }"
            :inputmode="$field->type === 'number' ? 'decimal' : null"
            :placeholder="match ($field->type) { 'url' => 'https://', 'location' => '51.5074, -0.1278', default => null }"
            wire:model="values.{{ $key }}" :label="$label" :description="$field->description"
        />
@endswitch
