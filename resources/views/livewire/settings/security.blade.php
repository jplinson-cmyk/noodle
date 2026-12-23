<div>
    @include('partials.settings-heading')

    <x-settings.layout :heading="__('Change your password')" :subheading="__('Use a long password that you do not use anywhere else.')">
        <form wire:submit="updatePassword" class="flex flex-col gap-6">
            <flux:input
                wire:model="current_password"
                :label="__('Current password')"
                type="password"
                required
                autocomplete="current-password"
                viewable
            />
            <flux:input
                wire:model="password"
                :label="__('New password')"
                type="password"
                required
                autocomplete="new-password"
                passwordrules="{{ \Illuminate\Validation\Rules\Password::defaults()->toPasswordRulesString() }}"
                viewable
            />
            <flux:input
                wire:model="password_confirmation"
                :label="__('Confirm new password')"
                type="password"
                required
                autocomplete="new-password"
                passwordrules="{{ \Illuminate\Validation\Rules\Password::defaults()->toPasswordRulesString() }}"
                viewable
            />
            <div>
                <flux:button variant="primary" type="submit" data-test="update-password-button">{{ __('Save new password') }}</flux:button>
            </div>
        </form>
    </x-settings.layout>
</div>
