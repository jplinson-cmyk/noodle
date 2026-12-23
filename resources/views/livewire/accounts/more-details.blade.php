<div class="max-w-xl">
    <x-page-header :title="__('More about you')">{{ __('Extra details this site asks for.') }}</x-page-header>

    <x-card>
        @if ($fields->isEmpty())
            <p class="text-muted">{{ __('This site asks for nothing else.') }}</p>
        @else
            <form wire:submit="save" class="flex flex-col gap-6">
                @include('livewire.accounts.custom-fields', ['locks' => true])
                @if ($fields->contains('locked', true))
                    <p class="text-sm text-muted">{{ __('Fields you cannot change are filled in by the staff of this site.') }}</p>
                @endif
                @if ($editable)
                    <div><flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button></div>
                @endif
            </form>
        @endif
    </x-card>
</div>
