@props(['tone' => 'neutral'])

<span {{ $attributes->class([
    'inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs leading-none font-semibold whitespace-nowrap',
    match ($tone) {
        'info' => 'bg-info-soft text-info',
        'success' => 'bg-success-soft text-success',
        'warning' => 'bg-warning-soft text-warning',
        'danger' => 'bg-danger-soft text-danger',
        default => 'bg-neutral-soft text-neutral-ink',
    },
]) }}>{{ $slot }}</span>
