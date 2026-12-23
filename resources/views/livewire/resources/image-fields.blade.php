{{-- One new picture for a Markdown text. $prefix goes before the field names, such as "settings.". --}}
<fieldset class="space-y-4">
    <legend class="font-medium">{{ __('Add an image (optional)') }}</legend>
    <flux:text>{{ __('It goes at the end of the text when you save. You can then move it by editing the text.') }}</flux:text>
    <x-file-input wire:model="{{ $prefix }}image" :label="__('Image')" accept="image/png,image/jpeg,image/gif,image/webp" />
    <flux:input wire:model="{{ $prefix }}image_alt" :label="__('Describe the image for people who cannot see it')" maxlength="300" />
</fieldset>
