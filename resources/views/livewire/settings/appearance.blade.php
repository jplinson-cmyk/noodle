<div>
    @include('partials.settings-heading')

    <x-settings.layout :heading="__('Light or dark')" :subheading="__('This is remembered on this device only.')">
        <flux:radio.group x-data x-model="$flux.appearance" :label="__('Appearance')" label:sr-only>
            <flux:radio value="light" :label="__('Light')" />
            <flux:radio value="dark" :label="__('Dark')" />
            <flux:radio value="system" :label="__('Same as device')" />
        </flux:radio.group>
    </x-settings.layout>
</div>
