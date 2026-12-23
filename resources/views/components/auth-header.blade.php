@props(['title', 'description' => null])

<div>
    <h1 class="text-[1.75rem]/[2.125rem] font-bold text-ink sm:text-[2rem]/[2.375rem]">{{ $title }}</h1>
    @if ($description)
        <p class="mt-2 text-muted">{{ $description }}</p>
    @endif
</div>
