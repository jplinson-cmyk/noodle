<x-block :title="__('My appointments')">
    @if ($appointments->isEmpty())
        <p class="text-muted">{{ __('You have no appointment coming up.') }}</p>
    @else
        <ul class="flex flex-col gap-3 text-sm">
            @foreach ($appointments as $time)
                @php($hosting = $time->host_id === $user->id)
                <li class="flex gap-2">
                    <flux:icon.calendar-days variant="mini" class="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                    <div class="min-w-0">
                        <a href="{{ $hosting ? route('appointments.list', $time->activity) : route('activities.show', $time->activity) }}" wire:navigate class="wrap-anywhere text-accent-content hover:underline">{{ $time->activity->title }}</a>
                        <p class="text-muted wrap-anywhere">
                            <time datetime="{{ $time->starts_at->toIso8601String() }}">{{ $time->day($user) }}, {{ $time->clock($user) }}</time><br>
                            {{ $hosting ? trans_choice(':count person comes to you|:count people come to you', $time->bookings_count) : __('With :name', ['name' => $time->host->name]) }}
                        </p>
                    </div>
                </li>
            @endforeach
        </ul>
    @endif
</x-block>
