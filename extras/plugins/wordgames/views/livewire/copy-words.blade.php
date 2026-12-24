<div>
    @if ($glossaries->isNotEmpty())
        {{-- The list lives in the form around this. It is sent along, so words that are not saved yet stay in it. --}}
        <div class="flex flex-wrap items-end gap-2">
            <flux:select wire:model="glossary" :label="__('Copy from a glossary')" class="max-w-xs">
                <option value="">{{ __('Choose...') }}</option>
                @foreach ($glossaries as $glossary)
                    <option value="{{ $glossary->id }}">{{ $glossary->title }}</option>
                @endforeach
            </flux:select>
            <flux:button x-on:click="$wire.copy($wire.$parent.settings.words ?? '').then(words => { if (typeof words === 'string') $wire.$parent.settings.words = words })">{{ __('Add its words') }}</flux:button>
        </div>
        <p class="mt-2 text-sm text-muted">{{ __('Adds the approved entries of one word to the list above. Save to keep them.') }}</p>
    @endif
</div>
