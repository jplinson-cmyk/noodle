{{-- compact: the small mark alone on a phone. An admin's own pictures replace the noodle and the name. --}}
@props(['compact' => false])

@php
    $short = null;
    $siteName = \App\Settings\Settings::get('site_name');
    $logo = \App\Settings\SiteImages::url('logo');
    $mark = \App\Settings\SiteImages::url('logo_compact') ?? $logo;
@endphp

<a {{ $attributes->class('flex min-w-0 shrink-0 items-center gap-2.5 rounded-sm') }} wire:navigate>
    @if ($compact && $mark)
        <img src="{{ $mark }}" alt="{{ $siteName }}" class="h-8 w-auto max-w-24 object-contain sm:hidden">
    @endif
    @if ($logo)
        <img src="{{ $logo }}" alt="{{ $siteName }}" @class(['h-9 w-auto max-w-48 object-contain', 'max-sm:hidden' => $compact])>
    @else
        <x-app-logo-icon @class(['size-8 shrink-0', 'max-sm:hidden' => $compact && $mark]) />
        @if ($compact && ($short = \App\Settings\Settings::get('site_short_name')))
            <span class="max-w-28 truncate text-lg font-semibold text-ink sm:hidden">{{ $short }}</span>
        @endif
        <span @class(['max-w-48 truncate text-lg font-semibold text-ink', 'max-sm:sr-only' => $compact && ! $short, 'max-sm:hidden' => $compact && $short])>{{ $siteName }}</span>
    @endif
</a>
