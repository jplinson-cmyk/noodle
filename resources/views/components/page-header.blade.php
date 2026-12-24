{{-- The page's only h1. hide-title keeps it for screen readers only. Slots: icon (left of the title), actions (right), and the default slot for a line under the title. --}}
@props(['title', 'breadcrumbs' => [], 'hideTitle' => false])

<header {{ $attributes->class('page-header mb-4 flex flex-col gap-2') }}>
    @if ($breadcrumbs)
        <nav aria-label="{{ __('Breadcrumb') }}">
            <ol class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
                @foreach ($breadcrumbs as $crumb)
                    <li class="flex max-w-full min-w-0 items-center gap-2">
                        @if (! $loop->first)
                            <span aria-hidden="true">/</span>
                        @endif
                        @if ($crumb['url'] ?? null)
                            <a href="{{ $crumb['url'] }}" wire:navigate class="truncate rounded-sm text-accent-content hover:underline">{{ $crumb['label'] }}</a>
                        @else
                            <span class="truncate" @if ($loop->last) aria-current="page"@endif>{{ $crumb['label'] }}</span>
                        @endif
                    </li>
                @endforeach
            </ol>
        </nav>
    @endif

    <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div class="flex max-w-full min-w-0 items-center gap-4">
            @if (isset($icon) && ! $hideTitle)
                <div class="shrink-0">{{ $icon }}</div>
            @endif
            <div class="min-w-0">
                <h1 @class(['text-[1.75rem]/[2.125rem] font-bold wrap-anywhere text-ink sm:text-[2rem]/[2.375rem]', 'sr-only' => $hideTitle])>{{ $title }}</h1>
                @if ($slot->isNotEmpty())
                    <div class="mt-1 text-muted">{{ $slot }}</div>
                @endif
            </div>
        </div>
        @isset($actions)
            <div class="flex flex-wrap items-center gap-2">{{ $actions }}</div>
        @endisset
    </div>
</header>
