<div>
    @if ($finished || $asks)
        <div class="mb-4 flex flex-wrap items-center gap-3">
            @if ($finished)
                <x-badge tone="success">{{ __('Course complete') }}</x-badge>
            @endif
            @if ($asks)
                <flux:button size="sm" wire:click="complete" wire:confirm="{{ __('Mark this course as complete? You cannot take this back.') }}">{{ __('Mark course complete') }}</flux:button>
            @endif
        </div>
    @endif
</div>
