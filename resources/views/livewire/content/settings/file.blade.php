<x-form-section :title="__('Select file')" open>
    @if ($activity)
        <div class="space-y-2">
            <flux:text>{{ __('Current file. Choosing another one replaces it.') }}</flux:text>
            <x-file-list :files="$activity->files()->where('collection', 'content')->get()" />
        </div>
    @endif

    <x-file-input :course="$course" wire:model="settings.file" :label="__('File')" />
</x-form-section>

<x-form-section :title="__('Appearance')">
    <flux:select wire:model="settings.display" :label="__('Display')">
        <flux:select.option value="auto">{{ __('Automatic: show it if the browser can, otherwise download') }}</flux:select.option>
        <flux:select.option value="embed">{{ __('Embed: inside its page on this site') }}</flux:select.option>
        <flux:select.option value="download">{{ __('Force download') }}</flux:select.option>
        <flux:select.option value="open">{{ __('Open: on its own in the same tab') }}</flux:select.option>
        <flux:select.option value="popup">{{ __('New window') }}</flux:select.option>
    </flux:select>
    <flux:checkbox wire:model="settings.show_size" :label="__('Show size')" />
    <flux:checkbox wire:model="settings.show_type" :label="__('Show type')" />
    <flux:checkbox wire:model="settings.show_date" :label="__('Show upload date')" />
</x-form-section>
