{{-- Decoration: always print the activity type or name beside it. type: a type key or an ActivityType. size: pixels. --}}
@props(['type', 'size' => 48])

@php
    $type = is_string($type) ? \App\Activities\ActivityTypes::all()[$type] ?? new \App\Activities\MissingType($type) : $type;
    $colour = match (method_exists($type, 'category') ? $type->category() : 'other') {
        'assessment' => 'text-kind-assessment',
        'collaboration' => 'text-kind-collaboration',
        'communication' => 'text-kind-communication',
        'interactive' => 'text-kind-interactive',
        'resource' => 'text-kind-resource',
        default => 'text-kind-other',
    };
@endphp

<span
    aria-hidden="true"
    style="width: {{ $size }}px; height: {{ $size }}px; border-radius: {{ min(16, round($size / 3)) }}px"
    {{ $attributes->class(['inline-flex shrink-0 items-center justify-center bg-current/10', $colour]) }}
>
    <flux:icon :name="$type->icon()" style="width: 50%; height: 50%" />
</span>
