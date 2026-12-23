{{-- A number and its unit. field: the settings key; the unit is in {field}_unit. --}}
<x-form-row :label="$label" :for="'quiz-'.$field" :help="$help" :error="'settings.'.$field">
    <div class="flex flex-wrap items-center gap-2" data-stacked>
        <div class="w-28"><flux:input :id="'quiz-'.$field" wire:model="settings.{{ $field }}" type="number" min="1" /></div>
        <div class="w-36">
            <flux:select wire:model="settings.{{ $field }}_unit" :aria-label="__('Unit for :field', ['field' => $label])">
                @foreach ($units as $unit => $name)
                    <option value="{{ $unit }}">{{ $name }}</option>
                @endforeach
            </flux:select>
        </div>
    </div>
</x-form-row>
