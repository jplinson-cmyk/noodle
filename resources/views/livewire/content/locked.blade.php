{{-- "Restrict access" in words. Students see what is missing, staff see every restriction that is set. --}}
@if ($reasons)
    <div class="mt-2 rounded-md bg-sunk-strong p-3 text-sm">
        <p class="flex flex-wrap items-center gap-2">
            <flux:icon.lock-closed variant="micro" class="shrink-0 text-muted" aria-hidden="true" />
            @if (! $locked)
                <x-badge>{{ __('Restricted') }}</x-badge>
            @endif
            <span class="font-bold">{{ __('Not available unless:') }}</span>
        </p>
        <ul class="ms-6 list-disc ps-4">
            @foreach ($reasons as $reason)
                <li class="wrap-anywhere">{{ $reason }}</li>
            @endforeach
        </ul>
    </div>
@endif
