@props(['icon' => null, 'title'])

<div {{ $attributes->class('flex flex-col items-center px-6 py-12 text-center') }}>
    @if ($icon)
        <span class="mb-4 flex size-20 items-center justify-center rounded-full bg-sunk-strong text-muted">
            <flux:icon :name="$icon" class="size-9" aria-hidden="true" />
        </span>
    @endif
    <p class="text-xl/6 font-bold text-ink">{{ $title }}</p>
    @if ($slot->isNotEmpty())
        <div class="mt-2 max-w-md text-muted">{{ $slot }}</div>
    @endif
    @isset($actions)
        <div class="mt-5 flex flex-wrap justify-center gap-2">{{ $actions }}</div>
    @endisset
</div>
