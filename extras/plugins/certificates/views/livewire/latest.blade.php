<x-block :title="__('My certificates')">
    @if ($certificates->isEmpty())
        <p class="text-muted">{{ __('You have no certificates yet.') }}</p>
    @else
        <ul class="flex flex-col gap-3 text-sm">
            @foreach ($certificates as $issued)
                <li class="flex gap-2">
                    <flux:icon.trophy variant="mini" class="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
                    <div class="min-w-0">
                        <a href="{{ route('certificates.print', $issued) }}" class="wrap-anywhere text-accent-content hover:underline">{{ $issued->course_title }}</a>
                        <p class="text-muted">{{ $issued->day() }}</p>
                    </div>
                </li>
            @endforeach
        </ul>
        <p class="mt-3 text-sm"><a href="{{ route('certificates.mine') }}" wire:navigate class="text-accent-content hover:underline">{{ __('All my certificates') }}</a></p>
    @endif
</x-block>
