<div class="space-y-8">
    @if ($learner)
        <section aria-labelledby="appointments-mine" class="space-y-3">
            <h2 id="appointments-mine" class="text-xl font-bold">{{ __('Your appointments') }}</h2>

            @if ($coming->isEmpty())
                <p class="text-muted">{{ __('You have no appointment coming up.') }}</p>
            @else
                <ul class="space-y-3">
                    @foreach ($coming as $booking)
                        @php($time = $booking->slot)
                        <li wire:key="booking-{{ $booking->id }}">
                            <x-card class="flex flex-wrap items-start justify-between gap-3">
                                <div class="min-w-0 space-y-1">
                                    <p class="font-bold"><time datetime="{{ $time->starts_at->toIso8601String() }}">{{ $time->day($user) }}, {{ $time->clock($user) }}</time></p>
                                    @include('appointments::details', ['time' => $time, 'joins' => true])
                                    @if ($book->shows_names && $time->bookings->isNotEmpty())
                                        <p class="text-muted wrap-anywhere">{{ __('Also there: :names', ['names' => $time->bookings->pluck('user.name')->implode(', ')]) }}</p>
                                    @endif
                                    @if ($booking->note)
                                        <p class="wrap-anywhere">{{ __('Your note: :note', ['note' => $booking->note]) }}</p>
                                    @endif
                                    @if ($free !== null && $time->starts_at->isFuture())
                                        <p class="text-sm text-muted">
                                            @if ($time->cancelUntil($book)->isFuture())
                                                {{ __('You can cancel until :time.', ['time' => App\Support\LocalTime::display($time->cancelUntil($book), $user)]) }}
                                            @else
                                                {{ __('It is too late to cancel this yourself. Ask your teacher.') }}
                                            @endif
                                        </p>
                                    @endif
                                </div>
                                @if ($free !== null && $time->cancelUntil($book)->isFuture())
                                    <flux:button wire:click="cancel({{ $booking->id }})" wire:confirm="{{ __('Remove your booking? Somebody else can take this time then.') }}" :aria-label="__('Remove my booking on :time', ['time' => $time->day($user).', '.$time->clock($user)])">{{ __('Remove my booking') }}</flux:button>
                                @endif
                            </x-card>
                        </li>
                    @endforeach
                </ul>
            @endif

            @if ($past->isNotEmpty())
                <details wire:ignore.self class="rounded-md border border-line bg-surface p-4">
                    <summary class="cursor-pointer">{{ trans_choice(':count earlier appointment|:count earlier appointments', $past->count()) }}</summary>
                    <ul class="mt-3 space-y-2 text-muted">
                        @foreach ($past->reverse() as $booking)
                            <li wire:key="past-{{ $booking->id }}" class="wrap-anywhere">{{ $booking->slot->day($user) }}, {{ $booking->slot->clock($user) }}. {{ __('With :name', ['name' => $booking->slot->host->name]) }}</li>
                        @endforeach
                    </ul>
                </details>
            @endif
        </section>

        <section aria-labelledby="appointments-free" class="space-y-3">
            <h2 id="appointments-free" class="text-xl font-bold">{{ __('Free times') }}</h2>

            @if ($free === null)
                <p class="text-muted">{{ __('You cannot book or cancel a time now.') }}</p>
            @elseif ($free->total() === 0)
                <x-empty-state icon="calendar-days" :title="__('No free times at the moment')">{{ __('Your teacher can add more. Look again later.') }}</x-empty-state>
            @else
                <p class="text-muted">
                    @if ($left)
                        {{ __('Choose a day and then a time.') }}
                        @if ($book->max_bookings > 1)
                            {{ trans_choice('You can still book :count time here.|You can still book :count times here.', $left) }}
                        @endif
                    @else
                        {{ __('You have booked as many times as you can here. To take another one, cancel an appointment first.') }}
                    @endif
                    {{ __('All times are in your own time zone.') }}
                </p>

                @foreach ($days as $day => $times)
                    <details wire:key="day-{{ $day }}" wire:ignore.self @if ($loop->first) open @endif class="group rounded-md border border-line bg-surface">
                        <summary class="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2">
                            <flux:icon.chevron-right variant="mini" class="shrink-0 text-muted transition-transform group-open:rotate-90" aria-hidden="true" />
                            <span class="flex-1 font-bold">{{ $times->first()->day($user) }}</span>
                            <span class="text-sm text-muted">{{ trans_choice(':count free time|:count free times', $times->count()) }}</span>
                        </summary>
                        <ul class="divide-y divide-line border-t border-line">
                            @foreach ($times as $time)
                                <li wire:key="time-{{ $time->id }}" class="flex items-start justify-between gap-3 px-4 py-3">
                                    <div class="min-w-0">
                                        <p><time datetime="{{ $time->starts_at->toIso8601String() }}" class="font-medium tabular-nums">{{ $time->clock($user) }}</time></p>
                                        @include('appointments::details', ['time' => $time, 'joins' => false])
                                        @if ($time->places > 1)
                                            <p class="text-sm text-muted">{{ trans_choice(':count place left|:count places left', $time->places - $time->bookings_count) }}</p>
                                        @endif
                                        @if ($book->shows_names && $time->bookings->isNotEmpty())
                                            <p class="text-sm text-muted wrap-anywhere">{{ __('Already there: :names', ['names' => $time->bookings->pluck('user.name')->implode(', ')]) }}</p>
                                        @endif
                                    </div>
                                    @if ($left)
                                        <flux:button variant="primary" class="shrink-0" wire:click="choose({{ $time->id }})" :aria-label="__('Book :time with :name', ['time' => $time->day($user).', '.$time->clock($user), 'name' => $time->host->name])">{{ __('Book') }}</flux:button>
                                    @endif
                                </li>
                            @endforeach
                        </ul>
                    </details>
                @endforeach

                @if ($free->hasPages())
                    <flux:pagination :paginator="$free" />
                @endif
            @endif
        </section>

        <flux:modal name="appointments-book" class="w-full max-w-lg">
            <form wire:submit="book" class="space-y-5">
                <h2 x-init="$el.closest('dialog')?.setAttribute('aria-label', $el.textContent.trim())" class="pe-8 text-xl/6 font-bold">{{ __('Book this time') }}</h2>

                @if ($inDialog)
                    <div class="space-y-1">
                        <p class="font-bold">{{ $inDialog->day($user) }}, {{ $inDialog->clock($user) }}</p>
                        @include('appointments::details', ['time' => $inDialog, 'joins' => false])
                    </div>
                @endif

                @error('time')
                    <x-alert tone="danger" role="alert">{{ $message }}</x-alert>
                    <div class="flex justify-end">
                        <flux:modal.close><flux:button variant="primary">{{ __('Back to the times') }}</flux:button></flux:modal.close>
                    </div>
                @else
                    <flux:textarea wire:model="note" rows="3" maxlength="500" :label="__('Note for your teacher (optional)')" :description="__('For example what you want to talk about. Only staff read it.')" />
                    @if ($inDialog)
                        <p class="text-muted">
                            @if ($inDialog->cancelUntil($book)->isFuture())
                                {{ __('You can cancel until :time.', ['time' => App\Support\LocalTime::display($inDialog->cancelUntil($book), $user)]) }}
                            @else
                                {{ __('It starts soon, so you cannot cancel it yourself after booking.') }}
                            @endif
                        </p>
                    @endif
                    <div class="flex flex-wrap justify-end gap-2">
                        <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                        <flux:button type="submit" variant="primary">{{ __('Book this time') }}</flux:button>
                    </div>
                @enderror
            </form>
        </flux:modal>
    @endif

    @if ($user->canMark($activity->course))
        <livewire:appointments::times :activity="$activity" :key="'times-'.$activity->id" />
    @endif
</div>
