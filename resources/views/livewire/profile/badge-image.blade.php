{{-- Decoration: the badge name is always beside it. --}}
@if ($badge->image)
    <img src="{{ route('files.show', $badge->image) }}" alt="" class="{{ $class ?? 'size-20' }} shrink-0 object-contain">
@else
    <span aria-hidden="true" class="{{ $class ?? 'size-20' }} flex shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-content"><flux:icon.trophy class="size-1/2" /></span>
@endif
