{{-- Open: students who do not meet this see the title and why. Closed: they see nothing. --}}
<label class="relative inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-sm has-focus-visible:outline-2 has-focus-visible:outline-accent" title="{{ __('Show or hide this from students who do not meet the restriction') }}">
    <input type="checkbox" wire:model="{{ $model }}" class="peer sr-only">
    <span class="sr-only">{{ __('Shown, with the reason, to students who do not meet this') }}</span>
    <flux:icon.eye variant="mini" class="hidden peer-checked:block" aria-hidden="true" />
    <flux:icon.eye-slash variant="mini" class="text-muted peer-checked:hidden" aria-hidden="true" />
</label>
