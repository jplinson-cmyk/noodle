@props(['value', 'label'])

@php $percent = (int) round(max(0, min(100, (float) $value))); @endphp

<div {{ $attributes }}>
    <div class="mb-1 flex items-baseline justify-between gap-3 text-sm">
        <span class="text-muted">{{ $label }}</span>
        <span class="text-ink tabular-nums">{{ __(':percent% complete', ['percent' => $percent]) }}</span>
    </div>
    <div class="strand" role="progressbar" aria-label="{{ $label }}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="{{ $percent }}">
        <div class="strand-done" style="width: {{ $percent }}%"></div>
    </div>
</div>
