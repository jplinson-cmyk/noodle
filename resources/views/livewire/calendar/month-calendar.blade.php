@php
    $link = fn (array $query) => route('calendar', array_filter(['course' => $course, ...$query]));
@endphp
<div>
    <x-page-header :title="__('Calendar')">
        <x-slot:actions>
            <flux:button variant="primary" wire:click="$dispatch('new-event', { date: @js($mode === 'day' ? $current->toDateString() : null) })">{{ __('New event') }}</flux:button>
        </x-slot:actions>
    </x-page-header>

    <div class="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
        <nav aria-label="{{ __('Calendar view') }}">
            <ul class="-m-1 flex gap-1 overflow-x-auto p-1">
                @foreach (['month' => __('Month'), 'day' => __('Day'), 'upcoming' => __('Upcoming events')] as $key => $label)
                    <li class="shrink-0">
                        <a href="{{ $link($key === 'month' ? [] : ['view' => $key]) }}" wire:navigate class="pill" @if ($mode === $key) aria-current="page" @endif>{{ $label }}</a>
                    </li>
                @endforeach
            </ul>
        </nav>
        <flux:select wire:model.live="course" class="w-full sm:w-64" :aria-label="__('Course')">
            <option value="">{{ __('All courses') }}</option>
            @foreach ($courses as $own)
                <option value="{{ $own->id }}">{{ $own->title }}</option>
            @endforeach
        </flux:select>
    </div>

    @if ($mode === 'month')
        <div class="mb-3 flex items-center justify-between gap-2">
            <flux:button variant="ghost" :href="$link(['month' => $current->subMonth()->format('Y-m')])" wire:navigate icon="chevron-left" :aria-label="__('Previous month: :month', ['month' => $current->subMonth()->translatedFormat('F Y')])">
                <span class="max-sm:sr-only">{{ $current->subMonth()->translatedFormat('F') }}</span>
            </flux:button>
            <h2 class="text-center text-xl font-bold">{{ $current->translatedFormat('F Y') }}</h2>
            <flux:button variant="ghost" :href="$link(['month' => $current->addMonth()->format('Y-m')])" wire:navigate icon:trailing="chevron-right" :aria-label="__('Next month: :month', ['month' => $current->addMonth()->translatedFormat('F Y')])">
                <span class="max-sm:sr-only">{{ $current->addMonth()->translatedFormat('F') }}</span>
            </flux:button>
        </div>

        <div class="overflow-hidden rounded-md border border-line bg-surface">
            <table class="w-full table-fixed border-collapse">
                <caption class="sr-only">{{ __('Events in :month', ['month' => $current->translatedFormat('F Y')]) }}</caption>
                <thead>
                    <tr>
                        @foreach ($weeks->first() as $date)
                            <th scope="col" abbr="{{ $date->translatedFormat('l') }}" class="border-b border-line px-1 py-2 text-center text-sm font-bold">{{ $date->translatedFormat('D') }}</th>
                        @endforeach
                    </tr>
                </thead>
                <tbody>
                    @foreach ($weeks as $week)
                        <tr>
                            @foreach ($week as $date)
                                @php
                                    $list = $days->get($date->toDateString(), collect());
                                    $inMonth = $date->isSameMonth($current);
                                    // Three fit. Late work never hides behind "more".
                                    $shown = $list->sortByDesc('overdue')->take(3)->sortBy('at');
                                @endphp
                                <td class="h-14 border-line p-1 align-top not-first:border-s md:h-28 {{ $loop->parent->first ? '' : 'border-t' }} {{ $inMonth ? '' : 'bg-paper' }}">
                                    <a
                                        href="{{ $link(['view' => 'day', 'day' => $date->toDateString()]) }}"
                                        wire:navigate
                                        aria-label="{{ $date->translatedFormat('l j F') }}, {{ trans_choice('{0} no events|{1} one event|[2,*] :count events', $list->count()) }}"
                                        @if ($date->equalTo($today)) aria-current="date" @endif
                                        class="mx-auto flex size-8 items-center justify-center rounded-full text-sm tabular-nums hover:underline md:ms-auto md:me-0 {{ $date->equalTo($today) ? 'bg-accent font-bold text-accent-foreground' : ($inMonth ? 'text-ink' : 'text-muted') }}"
                                    >{{ $date->day }}</a>
                                    @if ($list->isNotEmpty())
                                        <div aria-hidden="true" class="mt-0.5 flex justify-center gap-0.5 md:hidden">
                                            @foreach ($shown as $entry)
                                                <span class="size-1.5 rounded-full {{ ['site' => 'bg-danger', 'course' => 'bg-warning', 'group' => 'bg-success', 'user' => 'bg-info'][$entry['type']] }}"></span>
                                            @endforeach
                                        </div>
                                        <div class="mt-1 flex flex-col gap-1 max-md:hidden">
                                            @foreach ($shown as $entry)
                                                @include('livewire.calendar.pill')
                                            @endforeach
                                            @if ($list->count() > 3)
                                                <a href="{{ $link(['view' => 'day', 'day' => $date->toDateString()]) }}" wire:navigate class="px-1 text-xs text-accent-content hover:underline">{{ __(':count more', ['count' => $list->count() - 3]) }}</a>
                                            @endif
                                        </div>
                                    @endif
                                </td>
                            @endforeach
                        </tr>
                    @endforeach
                </tbody>
            </table>
        </div>

        <div class="mt-6 md:hidden">
            @forelse ($days->filter(fn ($list, $date) => str_starts_with($date, $current->format('Y-m'))) as $date => $list)
                @php $heading = \Illuminate\Support\Facades\Date::parse($date); @endphp
                <section class="not-first:mt-6">
                    <h3 class="mb-2 text-base font-bold">
                        {{ $heading->translatedFormat('l j F') }}
                        @if ($heading->equalTo($today))
                            <x-badge tone="info">{{ __('Today') }}</x-badge>
                        @endif
                    </h3>
                    <ul class="flex flex-col gap-2">
                        @foreach ($list as $entry)
                            <li>@include('livewire.calendar.entry')</li>
                        @endforeach
                    </ul>
                </section>
            @empty
                <p class="text-muted">{{ __('Nothing on this month.') }}</p>
            @endforelse
        </div>
    @elseif ($mode === 'day')
        <div class="mb-3 flex items-center justify-between gap-2">
            <flux:button variant="ghost" :href="$link(['view' => 'day', 'day' => $current->subDay()->toDateString()])" wire:navigate icon="chevron-left" :aria-label="__('Previous day')" />
            <h2 class="text-center text-xl font-bold">{{ $current->translatedFormat('l, j F Y') }}</h2>
            <flux:button variant="ghost" :href="$link(['view' => 'day', 'day' => $current->addDay()->toDateString()])" wire:navigate icon="chevron-right" :aria-label="__('Next day')" />
        </div>
        @if ($entries->isEmpty())
            <x-empty-state icon="calendar-days" :title="__('There are no events on this day')" />
        @else
            <ul class="flex flex-col gap-3">
                @foreach ($entries as $entry)
                    <li>@include('livewire.calendar.entry')</li>
                @endforeach
            </ul>
        @endif
    @else
        @forelse ($days as $date => $list)
            <section class="not-first:mt-6">
                <h2 class="mb-2 text-lg font-bold">{{ $list->first()['local']->translatedFormat('l, j F Y') }}</h2>
                <ul class="flex flex-col gap-3">
                    @foreach ($list as $entry)
                        <li>@include('livewire.calendar.entry')</li>
                    @endforeach
                </ul>
            </section>
        @empty
            <x-empty-state icon="calendar-days" :title="__('There are no upcoming events')">
                {{ trans_choice('Nothing in the next day.|Nothing in the next :count days.', $lookahead) }}
            </x-empty-state>
        @endforelse
    @endif

    <section class="mt-6" aria-labelledby="calendar-key">
        <h2 id="calendar-key" class="mb-2 text-sm font-bold">{{ __('Show or hide') }}</h2>
        <div class="flex flex-wrap gap-2">
            @foreach (['site' => [__('Site events'), 'globe-alt'], 'course' => [__('Course events'), 'academic-cap'], 'group' => [__('Group events'), 'user-group'], 'user' => [__('User events'), 'user']] as $type => [$label, $icon])
                @php $on = ! in_array($type, $hiddenTypes, true); @endphp
                <button
                    type="button"
                    wire:click="switchType('{{ $type }}')"
                    wire:key="type-{{ $type }}"
                    aria-pressed="{{ $on ? 'true' : 'false' }}"
                    class="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line-strong px-3 text-sm {{ $on ? ['site' => 'bg-danger-soft text-danger', 'course' => 'bg-warning-soft text-warning', 'group' => 'bg-success-soft text-success', 'user' => 'bg-info-soft text-info'][$type] : 'bg-surface text-muted line-through' }}"
                >
                    <flux:icon :name="$on ? $icon : 'eye-slash'" variant="micro" aria-hidden="true" />
                    {{ $label }}
                </button>
            @endforeach
        </div>
    </section>

    <footer class="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4 text-sm">
        <flux:button size="sm" :href="route('calendar.export')" wire:navigate>{{ __('Import or export calendars') }}</flux:button>
        <span class="text-muted">{{ __('Times are in :zone.', ['zone' => $zone]) }}</span>
    </footer>

    <livewire:calendar.event-form />
</div>
