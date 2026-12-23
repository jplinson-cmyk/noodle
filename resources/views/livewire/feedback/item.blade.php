{{-- One question, text or page break as people see it. Needs $item, $number (or null), $activity, $live (bound to answers or not). --}}
@php
    $options = $item->options ?? [];
    $field = "answers.{$item->id}";
    $name = "item-{$item->id}";
    $style = $options['style'] ?? null;
    $grouped = in_array($style, ['radio', 'checkbox'], true);
    $bind = new Illuminate\View\ComponentAttributeBag(($live ? ['wire:model' => $field] : ['disabled' => true]) + ['aria-labelledby' => "{$name}-prompt"]);
@endphp

@if ($item->type === 'page_break')
    <p class="flex items-center gap-3 text-sm text-muted"><span class="h-px flex-1 bg-line"></span>{{ __('Page break') }}<span class="h-px flex-1 bg-line"></span></p>
@elseif ($item->type === 'label')
    <x-markdown :text="$item->prompt" />
@elseif ($item->type === 'information')
    @if ($item->prompt)
        <x-markdown :text="$item->prompt" />
    @endif
    <p class="text-subtle">{{ App\Feedback\Questions::information($item, $activity) }}</p>
@else
    <div @if ($grouped) role="{{ $style === 'radio' ? 'radiogroup' : 'group' }}" aria-labelledby="{{ $name }}-prompt" @endif>
        <div id="{{ $name }}-prompt" class="mb-2 flex gap-2 font-medium">
            @if ($number)
                <span>{{ $number }}.</span>
            @endif
            <x-markdown :text="$item->prompt" class="min-w-0" />
            @if ($item->is_required)
                <span class="required-mark mt-1" role="img" aria-label="{{ __('Required') }}"></span>
            @endif
        </div>

        @if ($grouped)
            <div @class(['gap-x-6 gap-y-2', 'flex flex-wrap' => $options['horizontal'] ?? false, 'grid' => ! ($options['horizontal'] ?? false)])>
                @if ($style === 'radio' && ! $item->is_required)
                    <label class="flex items-start gap-2 text-muted">
                        <input type="radio" name="{{ $name }}" value="" {{ $bind->except('aria-labelledby') }} class="mt-1 size-4 shrink-0 accent-(--color-accent)">
                        <span>{{ __('Not selected') }}</span>
                    </label>
                @endif
                @foreach ($options['choices'] ?? [] as $choice)
                    <label class="flex items-start gap-2" wire:key="{{ $name }}-{{ $choice['id'] }}">
                        <input type="{{ $style }}" name="{{ $name }}" value="{{ $choice['id'] }}" {{ $bind->except('aria-labelledby') }} class="mt-1 size-4 shrink-0 accent-(--color-accent)">
                        <span class="min-w-0 wrap-anywhere">{{ $item->type === 'rated' ? '('.(float) $choice['value'].') ' : '' }}{{ $choice['text'] }}</span>
                    </label>
                @endforeach
            </div>
        @elseif ($style === 'dropdown')
            <flux:select :attributes="$bind->class('max-w-md')">
                <option value="">{{ __('Choose...') }}</option>
                @foreach ($options['choices'] ?? [] as $choice)
                    <option value="{{ $choice['id'] }}">{{ $item->type === 'rated' ? '('.(float) $choice['value'].') ' : '' }}{{ $choice['text'] }}</option>
                @endforeach
            </flux:select>
        @elseif ($item->type === 'numeric')
            @if (isset($options['min']) || isset($options['max']))
                <p class="mb-1 text-sm text-muted">
                    {{ match (true) {
                        isset($options['min'], $options['max']) => __('From :min to :max', ['min' => (float) $options['min'], 'max' => (float) $options['max']]),
                        isset($options['min']) => __(':min or more', ['min' => (float) $options['min']]),
                        default => __(':max or less', ['max' => (float) $options['max']]),
                    } }}
                </p>
            @endif
            <flux:input :attributes="$bind->merge(['inputmode' => 'decimal'])->class('max-w-40')" />
        @elseif ($item->type === 'short_text')
            <flux:input :attributes="$bind->merge(['maxlength' => $options['max_length'] ?? 255])" />
        @else
            <flux:textarea rows="5" :attributes="$bind" />
        @endif

        @if ($live)
            <flux:error :name="$field" />
            <flux:error name="{{ $field }}.*" />
        @endif
    </div>
@endif
