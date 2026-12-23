{{-- Filters a list by first letter. The bound value is '' for all, or one capital letter. --}}
@props(['label' => __('First name')])

<div
    x-data="{ letter: '' }"
    x-modelable="letter"
    role="group"
    aria-label="{{ $label }}"
    {{ $attributes->class('flex flex-wrap items-center gap-y-1 text-sm') }}
>
    <span aria-hidden="true" class="me-2">{{ $label }}</span>
    @foreach (['', ...range('A', 'Z')] as $letter)
        <button
            type="button"
            x-on:click="letter = @js($letter)"
            x-bind:aria-pressed="(letter === @js($letter)).toString()"
            class="-ms-px min-w-7 border border-line bg-surface px-1.5 py-1 text-accent-content hover:bg-sunk-strong focus-visible:z-10 aria-pressed:border-accent aria-pressed:bg-accent aria-pressed:text-accent-foreground"
        >{{ $letter === '' ? __('All') : $letter }}</button>
    @endforeach
</div>
