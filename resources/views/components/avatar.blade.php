{{-- Decoration beside a visible name. size: pixels. --}}
@props(['user', 'size' => 35])

@php
    $picture = method_exists($user, 'avatarUrl') ? $user->avatarUrl() : null;
    $style = "width: {$size}px; height: {$size}px; font-size: ".round($size * 0.4).'px';
@endphp

@if ($picture)
    <img src="{{ $picture }}" alt="" style="{{ $style }}" {{ $attributes->class('shrink-0 rounded-full object-cover') }}>
@else
    <span aria-hidden="true" style="{{ $style }}" {{ $attributes->class('inline-flex shrink-0 items-center justify-center rounded-full bg-neutral-soft font-semibold text-neutral-ink select-none') }}>{{ $user->initials() }}</span>
@endif
