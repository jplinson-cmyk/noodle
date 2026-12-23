{{-- Under a section shown on its own: the sections before and after it, and a list to jump to any other. --}}
@php
    $listed = $all->reject(fn ($other) => $other->isGeneral())->values();
    $at = $listed->search(fn ($other) => $other->is($single));
    $before = $at === false ? null : $listed->get($at - 1);
    $after = $at === false ? $listed->first() : $listed->get($at + 1);
    $to = fn ($other) => route('courses.show', [$course, 'section' => $other->id]);
@endphp

<nav aria-label="{{ __('Other sections') }}" class="mt-4 grid items-center gap-3 sm:grid-cols-3">
    <div class="min-w-0">
        @if ($before)
            <a href="{{ $to($before) }}" wire:navigate rel="prev" class="flex min-h-11 items-center gap-1 rounded-sm text-accent-content hover:underline">
                <flux:icon.chevron-left variant="mini" class="shrink-0 rtl:rotate-180" aria-hidden="true" />
                <span class="min-w-0 truncate"><span class="sr-only">{{ __('Previous section:') }}</span> {{ $before->title }}</span>
            </a>
        @endif
    </div>
    <flux:select size="sm" :aria-label="__('Jump to a section')" x-on:change="$event.target.value && Livewire.navigate($event.target.value)">
        <flux:select.option value="">{{ __('Jump to...') }}</flux:select.option>
        <flux:select.option :value="route('courses.show', $course)">{{ __('Main course page') }}</flux:select.option>
        @foreach ($listed as $other)
            @continue($other->is($single))
            <flux:select.option :value="$to($other)">{{ $other->title }}</flux:select.option>
        @endforeach
    </flux:select>
    <div class="min-w-0">
        @if ($after)
            <a href="{{ $to($after) }}" wire:navigate rel="next" class="flex min-h-11 items-center justify-end gap-1 rounded-sm text-accent-content hover:underline">
                <span class="min-w-0 truncate"><span class="sr-only">{{ __('Next section:') }}</span> {{ $after->title }}</span>
                <flux:icon.chevron-right variant="mini" class="shrink-0 rtl:rotate-180" aria-hidden="true" />
            </a>
        @endif
    </div>
</nav>
