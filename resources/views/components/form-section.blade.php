{{-- A part of a form that opens and closes. Open the first one. One with a required field starts open; app.js opens any that holds an error. --}}
@props(['title', 'open' => false])

@php
    // Attribute by attribute, so the word in a text or a > inside a value does not count.
    $open = $open || preg_match('/<(?:input|select|textarea)(?:\s+[^\s=>"]+(?:="[^"]*")?)*?\s+required[\s=>]/', $slot);
@endphp

<div x-data="formSection" {{ $attributes->class('form-section') }}>
    <button type="button" class="form-section-all" x-on:click="toggleAll()" x-on:toggle.capture.window="count()" x-text="allOpen ? @js(__('Collapse all')) : @js(__('Expand all'))">{{ __('Expand all') }}</button>
    <details wire:ignore.self @if ($open) open @endif>
        <summary>
            <span class="form-section-arrow flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-content transition-transform"><flux:icon.chevron-right variant="micro" aria-hidden="true" /></span>
            {{ $title }}
        </summary>
        <div>{{ $slot }}</div>
    </details>
</div>
