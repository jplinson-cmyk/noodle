{{-- A question-mark button that opens a short explanation. Put it beside a label, not inside one. --}}
@props(['text' => null, 'label' => __('Help')])

<flux:tooltip toggleable position="top" {{ $attributes->class('inline-flex align-middle') }}>
    <button type="button" class="inline-flex size-6 items-center justify-center rounded-full text-accent-content" aria-label="{{ $label }}">
        <flux:icon.question-mark-circle variant="mini" aria-hidden="true" />
    </button>
    <flux:tooltip.content class="max-w-72 border border-line bg-surface! px-3! py-2! text-sm! font-normal! text-ink!">{{ $text ?? $slot }}</flux:tooltip.content>
</flux:tooltip>
