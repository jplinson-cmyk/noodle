{{-- Sections and activities, in the left drawer. Closed sections are the same ones as on the course page. --}}
@php
    [$general, $rest] = $sections->partition(fn ($section) => $section->isGeneral());
    $closable = $rest->pluck('id')->values();
@endphp

<nav
    aria-label="{{ __('Course index') }}"
    x-data="{
        @include('livewire.content.collapsing')
        seen: null,
        init() {
            this.watcher = new IntersectionObserver((rows) => rows.forEach((row) => row.isIntersecting && (this.seen = row.target.dataset.outline)), { rootMargin: '-15% 0px -75% 0px' });
            document.querySelectorAll('[data-outline]').forEach((row) => this.watcher.observe(row));
        },
        destroy() { this.watcher.disconnect(); },
    }"
    x-on:sections-collapsed.window="collapsed = $event.detail"
    x-on:click="$event.target.closest('[data-dialog]') && ! wide && hide()"
>
    <p class="sr-only" role="status">{{ $announcement }}</p>

    @if ($kept)
        <x-alert tone="warning" role="alert" class="mb-2" wire:key="kept-{{ $kept->id }}">
            {{ __(':title was not deleted, because there is still something in it. You can hide it instead.', ['title' => $kept->title]) }}
        </x-alert>
    @endif

    @if ($closable->isNotEmpty())
        <p class="mb-1 text-end text-sm">@include('livewire.content.collapse-all')</p>
    @endif

    @if ($sections->isEmpty())
        <p class="text-sm text-muted">{{ __('Nothing here yet.') }}</p>
    @endif

    <ul>
        @foreach ($general as $section)
            @if ($section->activities->isNotEmpty() || $editing)
                @include('livewire.content.index-section')
            @endif
        @endforeach
    </ul>
    <ul @if ($editing) wire:sort="sortSection" wire:sort:config="{ handle: '[data-index-section-handle]' }" @endif>
        @foreach ($rest as $section)
            @include('livewire.content.index-section')
        @endforeach
    </ul>
</nav>
