<flux:menu>
    <flux:menu.radio.group x-data x-model="$flux.appearance">
        <flux:menu.radio value="light">{{ __('Light') }}</flux:menu.radio>
        <flux:menu.radio value="dark">{{ __('Dark') }}</flux:menu.radio>
        <flux:menu.radio value="system">{{ __('System') }}</flux:menu.radio>
    </flux:menu.radio.group>
</flux:menu>
