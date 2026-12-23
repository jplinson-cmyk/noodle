<x-form-section :title="__('Address')" open>
    <flux:input wire:model="settings.url" type="url" :label="__('External URL')" placeholder="https://" maxlength="2048" required />
</x-form-section>

<x-form-section :title="__('Appearance')">
    <flux:select wire:model="settings.display" :label="__('Display')">
        <flux:select.option value="auto">{{ __('Automatic: open in a new tab') }}</flux:select.option>
        <flux:select.option value="embed">{{ __('Embed: inside its page on this site') }}</flux:select.option>
        <flux:select.option value="open">{{ __('Open: in the same tab') }}</flux:select.option>
        <flux:select.option value="popup">{{ __('New window') }}</flux:select.option>
    </flux:select>
    <flux:text>{{ __('Many websites do not allow embedding. YouTube videos do.') }}</flux:text>
</x-form-section>
