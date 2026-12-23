{{-- One event inside a month cell. The kind and state are always written, for screen readers and for people who cannot tell the colours apart. --}}
@php
    $tone = ['site' => 'bg-danger-soft text-danger', 'course' => 'bg-warning-soft text-warning', 'group' => 'bg-success-soft text-success', 'user' => 'bg-info-soft text-info'][$entry['type']];
@endphp
<a
    href="{{ $entry['url'] ?? $link(['view' => 'day', 'day' => $entry['local']->toDateString()]) }}"
    wire:navigate
    title="{{ $entry['title'] }}{{ $entry['course'] ? ', '.$entry['course']->title : '' }}"
    class="flex items-start gap-1 rounded-sm px-1.5 py-1 text-xs hover:underline {{ $entry['overdue'] ? 'bg-danger-soft text-danger' : ($entry['done'] ? 'bg-neutral-soft text-neutral-ink' : $tone) }}"
>
    <flux:icon :name="$entry['icon']" variant="micro" class="mt-px size-3 shrink-0" aria-hidden="true" />
    <span class="min-w-0">
        @if ($entry['overdue'])
            <strong>{{ __('Overdue') }}</strong>
        @elseif ($entry['done'])
            <strong>{{ __('Done') }}</strong>
        @endif
        <span class="line-clamp-2 wrap-anywhere">{{ $entry['title'] }}@if ($entry['label'])<span @class(['sr-only' => str_starts_with($entry['key'], 'due-')])> ({{ Str::lower($entry['label']) }})</span>@endif</span>
    </span>
</a>
