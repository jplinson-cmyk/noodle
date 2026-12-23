<x-empty-state icon="document-duplicate" :title="__('This page has not been written yet')">
    @if ($canWrite)
        <x-slot:actions>
            <flux:button variant="primary" :href="\App\Wiki\WikiPages::url($activity, $space, $title, 'edit')" wire:navigate>{{ __('Write this page') }}</flux:button>
        </x-slot:actions>
    @endif
</x-empty-state>
