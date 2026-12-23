{{-- Time left, or the date an attempt ends. Needs secondsLeft and endsAt from RunsAttempt::clock(). --}}
@if ($secondsLeft !== null)
    <div
        wire:ignore
        x-data="{
            end: Date.now() + {{ $secondsLeft }} * 1000,
            left: {{ $secondsLeft }},
            clock: null,
            init() {
                this.tick();
                this.clock = setInterval(() => this.tick(), 1000);
            },
            destroy() {
                clearInterval(this.clock);
            },
            tick() {
                this.left = Math.max(0, Math.ceil((this.end - Date.now()) / 1000));

                if (this.left === 0) {
                    clearInterval(this.clock);
                    $wire.timeUp();
                }
            },
            get time() {
                let two = (n) => String(n).padStart(2, '0');

                return Math.floor(this.left / 3600) + ':' + two(Math.floor(this.left / 60) % 60) + ':' + two(this.left % 60);
            },
            get warning() {
                if (this.left === 0) return @js(__('Time is up.'));
                if (this.left <= 60) return @js(__('Less than 1 minute left.'));
                if (this.left <= 300) return @js(__('Less than 5 minutes left.'));

                return '';
            },
        }"
        class="mb-2 rounded-md border px-3 py-2"
        x-bind:class="left <= 60 ? 'border-danger-line bg-danger-soft text-danger' : 'border-line text-ink'"
    >
        <p>
            {{ __('Time left') }}
            <span role="timer" class="ms-1 font-bold tabular-nums" x-text="time"></span>
        </p>
        {{-- The text changes only at 5 minutes, 1 minute and 0, so it is announced three times, not every second. --}}
        <p role="alert" class="text-sm font-medium" x-text="warning"></p>
    </div>
@elseif ($endsAt)
    <p class="mb-2 text-sm text-muted">{{ __('Ends') }} <x-datetime :value="$endsAt" /></p>
@endif
