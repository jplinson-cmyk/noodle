<section aria-labelledby="appointments-times" class="space-y-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 id="appointments-times" class="text-xl font-bold">{{ $teacher ? __('Times students can book') : __('Times students can book with you') }}</h2>
        <flux:button variant="primary" icon="plus" wire:click="add">{{ __('Add times') }}</flux:button>
    </div>

    @if ($warning)
        <x-alert tone="warning" role="alert">{{ $warning }}</x-alert>
    @endif
    @unless ($current)
        <flux:error name="time" />
    @endunless

    @if ($offered->total() === 0)
        <x-empty-state icon="calendar-days" :title="__('No times from today on')">{{ __('Add one time, or a whole row at once, for example from 9:00 to 12:00 with 15 minutes for each student.') }}</x-empty-state>
    @else
        @foreach ($days as $day => $times)
            <div wire:key="day-{{ $day }}" class="rounded-md border border-line bg-surface">
                <h3 class="border-b border-line px-4 py-3 font-bold">{{ $times->first()->day($user) }}</h3>
                <ul class="divide-y divide-line">
                    @foreach ($times as $time)
                        <li wire:key="time-{{ $time->id }}" class="flex items-start justify-between gap-3 px-4 py-3">
                            <div class="min-w-0 space-y-1">
                                <p class="flex flex-wrap items-center gap-2">
                                    <time datetime="{{ $time->starts_at->toIso8601String() }}" class="font-medium tabular-nums">{{ $time->clock($user) }}</time>
                                    <x-badge :tone="$time->bookings_count ? 'success' : 'neutral'">{{ $time->bookings_count === 0 ? __('Free') : ($time->places === 1 ? __('Booked') : __(':taken of :places places booked', ['taken' => $time->bookings_count, 'places' => $time->places])) }}</x-badge>
                                </p>
                                @if ($time->bookings_count)
                                    @php($more = $time->bookings_count - $time->bookings->count())
                                    <p class="wrap-anywhere">{{ $time->bookings->pluck('user.name')->implode(', ') }}{{ $more ? ' '.trans_choice('{1} and :count more|[2,*] and :count more', $more) : '' }}</p>
                                @endif
                                @include('appointments::details', ['time' => $time, 'joins' => true])
                            </div>
                            @if ($time->starts_at->isFuture())
                                @php($when = $time->day($user).', '.$time->clock($user))
                                <div class="flex shrink-0">
                                    <flux:button variant="ghost" icon="pencil" wire:click="edit({{ $time->id }})" :aria-label="__('Change or move :time', ['time' => $when])" />
                                    <flux:button variant="ghost" icon="trash" wire:click="delete({{ $time->id }})" wire:confirm="{{ trans_choice('{0} Delete this time?|{1} Delete this time? One person booked it and gets a message.|[2,*] Delete this time? :count people booked it and get a message.', $time->bookings_count) }}" :aria-label="__('Delete :time', ['time' => $when])" />
                                </div>
                            @endif
                        </li>
                    @endforeach
                </ul>
            </div>
        @endforeach

        @if ($offered->hasPages())
            <flux:pagination :paginator="$offered" />
        @endif
    @endif

    <flux:modal name="appointments-time" class="w-full max-w-2xl">
        <form wire:submit="save" class="space-y-5">
            <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="pe-8 text-xl/6 font-bold">{{ $current ? __('Change this time') : __('Add times') }}</h2>

            <flux:error name="time" />
            @if ($current)
                @if ($current->bookings_count)
                    <p class="text-muted">{{ __('Whoever booked it gets a message when you change the time, the length, the place or the person.') }}</p>
                @endif
            @else
                <flux:checkbox wire:model.live="row" :label="__('Make a row of times')" :description="__('For example 9:00, 9:15, 9:30 and so on until 12:00.')" />
            @endif

            <div class="grid gap-5 sm:grid-cols-2">
                <x-datetime-input wire:model="startsAt" required :label="$row && ! $current ? __('First time starts') : __('Starts')" :description:trailing="__('In your own time zone.')" />
                <flux:input type="number" min="5" max="720" required wire:model="minutes" :label="__('Length in minutes')" />
                @if ($row && ! $current)
                    <flux:input type="time" required wire:model="until" :label="__('Last time ends by')" :description:trailing="__('On the same day.')" />
                    <flux:input type="number" min="0" max="720" required wire:model="pause" :label="__('Pause between two times in minutes')" />
                @endif
                <flux:input type="number" min="1" max="200" required wire:model="places" :label="__('Places at each time')" :description:trailing="__('1 means a talk with one student.')" />
                @if ($teacher)
                    <flux:select wire:model="host" :label="__('With')">
                        @foreach ($hosts as $id => $name)
                            <option value="{{ $id }}">{{ $name }}</option>
                        @endforeach
                    </flux:select>
                @endif
            </div>
            <flux:input wire:model="place" maxlength="300" :label="__('Where (optional)')" :description:trailing="__('A room, or a link that starts with https://. Students see the link after they book.')" />
            <flux:textarea wire:model="note" rows="2" maxlength="500" :label="__('Note for students (optional)')" />

            <div class="flex flex-wrap justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ $current ? __('Save') : __('Add') }}</flux:button>
            </div>
        </form>
    </flux:modal>
</section>
