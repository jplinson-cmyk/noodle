{{-- One event as a card, in the day view, the upcoming list and the month list on a phone. The state is always written in words. --}}
@php
    $event = $entry['event'];
    $time = fn ($local) => \App\Livewire\Calendar\CalendarSettings::time($local, $user);
    $kind = ['site' => __('Site event'), 'course' => __('Course event'), 'group' => __('Group event'), 'user' => __('User event')][$entry['type']];
@endphp
<article class="rounded-md border border-line bg-surface">
    <header class="flex items-start gap-3 rounded-t-md px-4 py-3 {{ ['site' => 'bg-danger-soft', 'course' => 'bg-warning-soft', 'group' => 'bg-success-soft', 'user' => 'bg-info-soft'][$entry['type']] }}">
        <flux:icon :name="$entry['icon']" variant="mini" class="mt-0.5 shrink-0" aria-hidden="true" />
        <h3 class="min-w-0 flex-1 text-base font-bold wrap-anywhere">
            @if ($entry['url'])
                <a href="{{ $entry['url'] }}" wire:navigate class="hover:underline">{{ $entry['title'] }}</a>
            @else
                {{ $entry['title'] }}
            @endif
        </h3>
        @if ($event && auth()->user()->can('update', $event))
            <div class="-my-1 flex shrink-0">
                <flux:button size="sm" variant="ghost" icon="pencil-square" wire:click="$dispatch('edit-event', { id: {{ $event->id }} })" :aria-label="__('Edit :title', ['title' => $entry['title']])" />
                <flux:button size="sm" variant="ghost" icon="trash" wire:click="$dispatch('delete-event', { id: {{ $event->id }} })" :aria-label="__('Delete :title', ['title' => $entry['title']])" />
            </div>
        @endif
    </header>
    <dl class="flex flex-col gap-1 px-4 py-3 text-sm">
        <div class="flex flex-wrap items-center gap-x-2">
            <dt class="sr-only">{{ __('When') }}</dt>
            <dd class="flex flex-wrap items-center gap-x-2">
                <flux:icon.clock variant="micro" class="text-muted" aria-hidden="true" />
                @if ($entry['label'])<span>{{ $entry['label'] }}</span>@endif
                <time datetime="{{ $entry['at']->toIso8601String() }}" class="tabular-nums">{{ $entry['local']->translatedFormat('j F Y') }}, {{ $time($entry['local']) }}</time>
                @if ($entry['ends'])
                    <span>{{ __('to') }} <span class="tabular-nums">{{ $entry['ends']->isSameDay($entry['local']) ? '' : $entry['ends']->translatedFormat('j F Y').', ' }}{{ $time($entry['ends']) }}</span></span>
                @endif
                @if ($entry['overdue'])
                    <x-badge tone="danger">{{ __('Overdue') }}</x-badge>
                @elseif ($entry['done'])
                    <x-badge tone="success">{{ __('Done') }}</x-badge>
                @endif
            </dd>
        </div>
        <div>
            <dt class="sr-only">{{ __('Kind') }}</dt>
            <dd class="flex flex-wrap items-center gap-x-2 text-muted">
                <flux:icon.calendar variant="micro" aria-hidden="true" />{{ $kind }}
                @if ($entry['course'])
                    <a href="{{ route('courses.show', $entry['course']) }}" wire:navigate class="text-accent-content hover:underline">{{ $entry['course']->title }}</a>
                @endif
            </dd>
        </div>
        @if ($event?->location)
            <div>
                <dt class="sr-only">{{ __('Place') }}</dt>
                <dd class="flex items-center gap-2 wrap-anywhere"><flux:icon.map-pin variant="micro" class="text-muted" aria-hidden="true" />{{ $event->location }}</dd>
            </div>
        @endif
        @if ($event?->description)
            <div>
                <dt class="sr-only">{{ __('Description') }}</dt>
                <dd><x-markdown :text="$event->description" /></dd>
            </div>
        @endif
    </dl>
    @if ($entry['url'])
        <footer class="border-t border-line px-4 py-2 text-sm">
            <a href="{{ $entry['url'] }}" wire:navigate class="text-accent-content hover:underline">{{ __('Go to activity') }}<span class="sr-only">: {{ $entry['title'] }}</span></a>
        </footer>
    @endif
</article>
