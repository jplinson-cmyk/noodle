<x-form-section :title="__('Appearance')" open>
    <flux:select wire:model="settings.numbering" :label="__('Chapter formatting')">
        <flux:select.option value="none">{{ __('None') }}</flux:select.option>
        <flux:select.option value="numbers">{{ __('Numbers') }}</flux:select.option>
        <flux:select.option value="bullets">{{ __('Bullets') }}</flux:select.option>
        <flux:select.option value="indented">{{ __('Indented') }}</flux:select.option>
    </flux:select>
    <flux:checkbox wire:model="settings.custom_titles" :label="__('Custom titles')" :description="__('Chapter titles appear only in the table of contents. Write your own headings in the text.')" />
    @unless ($activity)
        <flux:text>{{ __('You add the chapters after saving.') }}</flux:text>
    @endunless
</x-form-section>
