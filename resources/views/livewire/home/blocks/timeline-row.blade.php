<li class="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
    @if ($row['local'])
        <time datetime="{{ $row['at']->toIso8601String() }}" class="w-16 shrink-0 text-sm tabular-nums {{ $row['overdue'] ? 'text-danger' : 'text-muted' }}">
            {{ \App\Livewire\Calendar\CalendarSettings::time($row['local'], $user) }}
            @if ($sort === 'courses')<span class="block text-xs">{{ $row['local']->translatedFormat('j M') }}</span>@endif
        </time>
    @endif
    <x-activity-icon :type="$row['activity']->type" size="32" />
    <div class="min-w-0 flex-1 basis-40">
        <h4 class="text-base font-normal wrap-anywhere">
            <a href="{{ route('activities.show', $row['activity']) }}" wire:navigate class="text-accent-content hover:underline">{{ $row['activity']->title }}</a>
            @if ($row['overdue'])
                <x-badge tone="danger">{{ __('Overdue') }}</x-badge>
            @endif
        </h4>
        <p class="text-sm wrap-anywhere text-muted">{{ $row['note'] }}@if ($sort === 'dates') · {{ $row['activity']->course->title }}@endif</p>
    </div>
    @if ($row['action'])
        <flux:button size="sm" :href="$row['url']" wire:navigate>{{ $row['action'] }}<span class="sr-only">: {{ $row['activity']->title }}</span></flux:button>
    @endif
</li>
