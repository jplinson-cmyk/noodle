{{-- What stands before the title of a discussion in a list. --}}
@if ($discussion->is_pinned)
    <flux:icon.bookmark variant="micro" class="inline text-muted" aria-hidden="true" /><span class="sr-only">{{ __('Pinned') }}:</span>
@endif
@if ($discussion->isLocked())
    <x-badge><flux:icon.lock-closed variant="micro" aria-hidden="true" />{{ __('Locked') }}</x-badge>
@endif
@if (! $discussion->isShownNow())
    <x-badge tone="warning">{{ __('Hidden from students now') }}</x-badge>
@endif
