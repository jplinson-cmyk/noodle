<x-form-section :title="__('Content')" open>
    <x-markdown-editor wire:model="settings.body" :label="__('Page content')" rows="14" />
    @include('livewire.resources.image-fields', ['prefix' => 'settings.'])
</x-form-section>

<x-form-section :title="__('Appearance')">
    <flux:checkbox wire:model="settings.show_title" :label="__('Display page name')" />
    <flux:checkbox wire:model="settings.show_description" :label="__('Display page description')" />
    <flux:checkbox wire:model="settings.show_modified" :label="__('Display last modified date')" />
</x-form-section>
