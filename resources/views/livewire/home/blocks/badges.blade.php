<x-block :title="__('Latest badges')">
    @if ($awards->isEmpty())
        <p class="text-muted">{{ __('You have no badges yet') }}</p>
    @else
        <ul class="grid grid-cols-3 gap-3">
            @foreach ($awards as $award)
                <li><a href="{{ route('badges.show', $award->hash) }}" wire:navigate class="flex flex-col items-center gap-1 text-center text-sm text-accent-content hover:underline">
                    @include('livewire.profile.badge-image', ['badge' => $award->badge, 'class' => 'size-14'])
                    <span class="wrap-anywhere">{{ $award->badge->name }}</span>
                </a></li>
            @endforeach
        </ul>
    @endif
    <p class="mt-3 text-sm"><a href="{{ route('badges.mine') }}" wire:navigate class="text-accent-content hover:underline">{{ __('My badges') }}</a></p>
</x-block>
