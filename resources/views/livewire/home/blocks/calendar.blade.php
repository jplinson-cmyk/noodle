<x-block :title="__('Calendar')">
    <div class="mb-2 flex items-center justify-between">
        <flux:button size="sm" variant="ghost" icon="chevron-left" wire:click="turn(-1)" :aria-label="__('Previous month')" />
        <p aria-live="polite" class="font-bold"><a href="{{ route('calendar', ['month' => $month->format('Y-m')]) }}" wire:navigate class="hover:underline">{{ $month->translatedFormat('F Y') }}</a></p>
        <flux:button size="sm" variant="ghost" icon="chevron-right" wire:click="turn(1)" :aria-label="__('Next month')" />
    </div>
    <table class="w-full table-fixed text-center text-sm">
        <caption class="sr-only">{{ $month->translatedFormat('F Y') }}</caption>
        <thead>
            <tr>
                @foreach ($weeks->first() as $date)
                    <th scope="col" abbr="{{ $date->translatedFormat('l') }}" class="py-1 font-bold">{{ $date->translatedFormat('D') }}</th>
                @endforeach
            </tr>
        </thead>
        <tbody>
            @foreach ($weeks as $week)
                <tr>
                    @foreach ($week as $date)
                        <td class="p-0.5">
                            @if ($date->isSameMonth($month))
                                @php $list = $days->get($date->toDateString(), collect()); @endphp
                                <a
                                    href="{{ route('calendar', ['view' => 'day', 'day' => $date->toDateString()]) }}"
                                    wire:navigate
                                    aria-label="{{ $date->translatedFormat('l j F') }}, {{ trans_choice('{0} no events|{1} one event|[2,*] :count events', $list->count()) }}"
                                    @if ($list->isNotEmpty()) title="{{ $list->pluck('title')->take(5)->implode(', ') }}" @endif
                                    @if ($date->equalTo($today)) aria-current="date" @endif
                                    class="mx-auto flex size-8 flex-col items-center justify-center rounded-full tabular-nums hover:bg-accent-soft {{ $date->equalTo($today) ? 'bg-accent font-bold text-accent-foreground hover:text-accent-content' : '' }}"
                                >
                                    <span class="leading-none">{{ $date->day }}</span>
                                    @if ($list->isNotEmpty())
                                        <span aria-hidden="true" class="mt-0.5 h-1 w-3.5 rounded-full bg-current"></span>
                                    @endif
                                </a>
                            @endif
                        </td>
                    @endforeach
                </tr>
            @endforeach
        </tbody>
    </table>
    <div class="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <a href="{{ route('calendar') }}" wire:navigate class="text-accent-content hover:underline">{{ __('Full calendar') }}</a>
        <flux:button size="sm" wire:click="$dispatch('new-event')">{{ __('New event') }}</flux:button>
    </div>
</x-block>
