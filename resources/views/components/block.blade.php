{{-- A card for the block drawer and the Dashboard. The actions slot sits at the right of the title. --}}
@props(['title'])

<section aria-label="{{ $title }}" {{ $attributes->class('card rounded-md border border-line bg-surface') }}>
    <header class="flex min-h-12 items-center justify-between gap-2 border-b border-line px-4 py-2">
        <h2 class="min-w-0 text-xl/6 font-bold wrap-anywhere">{{ $title }}</h2>
        @isset($actions)
            <div class="flex shrink-0 items-center gap-1">{{ $actions }}</div>
        @endisset
    </header>
    <div class="p-4">{{ $slot }}</div>
</section>
