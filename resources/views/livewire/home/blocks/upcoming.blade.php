<x-block :title="__('Upcoming events')">
    @if ($entries->isEmpty())
        <p class="text-muted">{{ __('There are no upcoming events') }}</p>
    @else
        <ul class="flex flex-col gap-3 text-sm">
            @foreach ($entries as $entry)
                <li class="flex gap-2">
                    <flux:icon :name="$entry['icon']" variant="mini" class="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                    <div class="min-w-0">
                        <a href="{{ $entry['url'] ?? route('calendar', ['view' => 'day', 'day' => $entry['local']->toDateString()]) }}" wire:navigate class="wrap-anywhere text-accent-content hover:underline">{{ $entry['title'] }}</a>
                        <p class="text-muted">
                            @if ($entry['label']){{ $entry['label'] }}@endif
                            <time datetime="{{ $entry['at']->toIso8601String() }}">{{ $entry['local']->translatedFormat('l, j F') }}, {{ \App\Livewire\Calendar\CalendarSettings::time($entry['local'], $user) }}</time>
                        </p>
                    </div>
                </li>
            @endforeach
        </ul>
    @endif
    <p class="mt-3 text-sm"><a href="{{ route('calendar', ['view' => 'upcoming']) }}" wire:navigate class="text-accent-content hover:underline">{{ __('Go to calendar') }}</a></p>
</x-block>
