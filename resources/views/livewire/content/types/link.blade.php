@php $link = $activity->link; @endphp

<div class="space-y-4">
    @if (! $link)
        <x-alert tone="warning">{{ __('This address is missing.') }}</x-alert>
    @elseif ($link->display === 'embed')
        {{-- The sandbox keeps the other website from moving this page somewhere else. --}}
        <iframe src="{{ $link->embedUrl() }}" title="{{ $activity->title }}" allow="fullscreen; picture-in-picture" allowfullscreen loading="lazy"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation"
            referrerpolicy="strict-origin-when-cross-origin" class="h-[70vh] w-full rounded-md border border-line bg-surface"></iframe>
        <p>
            {{ __('Nothing shown? This website may not allow it.') }}
            <a href="{{ $link->url }}" target="_blank" rel="noopener noreferrer" class="text-accent-content underline-offset-4 hover:underline">{{ __('Open it in a new tab') }}</a>
        </p>
    @else
        <p>
            <a href="{{ $link->url }}" @if ($link->display !== 'open') target="_blank" @endif rel="noopener noreferrer"
                class="inline-flex items-center gap-2 text-accent-content underline-offset-4 hover:underline">
                <flux:icon.arrow-top-right-on-square variant="mini" class="shrink-0" aria-hidden="true" />
                <span class="break-all">{{ __('Open :address', ['address' => $link->url]) }}</span>
                @if ($link->display !== 'open')
                    <span class="sr-only">{{ __('(opens in a new tab)') }}</span>
                @endif
            </a>
        </p>
    @endif
</div>
