{{-- tone: info, success, warning, danger, neutral. Pass role="alert" for a problem that needs attention at once. --}}
@props(['tone' => 'info', 'dismissible' => false])

@php
    [$colours, $icon] = match ($tone) {
        'success' => ['border-success-line bg-success-soft text-success', 'check-circle'],
        'warning' => ['border-warning-line bg-warning-soft text-warning', 'exclamation-triangle'],
        'danger' => ['border-danger-line bg-danger-soft text-danger', 'exclamation-circle'],
        'neutral' => ['border-line bg-sunk-strong text-ink', 'information-circle'],
        default => ['border-info-line bg-info-soft text-info', 'information-circle'],
    };
@endphp

<div @unless ($attributes->has("role")) role="status" @endunless @if ($dismissible) x-data="{ shown: true }" x-show="shown" @endif {{ $attributes->class(['flex items-start gap-3 rounded-md border px-4 py-3', $colours]) }}>
    <flux:icon :name="$icon" variant="mini" class="mt-0.5 shrink-0" aria-hidden="true" />
    <div class="min-w-0 flex-1 wrap-anywhere">{{ $slot }}</div>
    @if ($dismissible)
        <button type="button" x-on:click="shown = false" class="-my-1 -me-2 flex size-8 shrink-0 items-center justify-center rounded-sm" aria-label="{{ __('Dismiss this message') }}">
            <flux:icon.x-mark variant="mini" aria-hidden="true" />
        </button>
    @endif
</div>
