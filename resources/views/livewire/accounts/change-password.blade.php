<div class="max-w-xl">
    <x-page-header :title="__('Choose a new password')">
        {{ __('An administrator asked for a new password for your account. After that you can go on.') }}
    </x-page-header>

    <x-card>
        @if ($byLink)
            <p class="mb-6">{{ __('We send a link to :email, so nobody else can choose your new password. You are logged out until you have used it.', ['email' => auth()->user()->email]) }}</p>
            <flux:button variant="primary" wire:click="sendLink">{{ __('Send me the link') }}</flux:button>
            <flux:error name="link" />
        @else
        <form wire:submit="save" class="flex flex-col gap-6">
            <flux:input wire:model="current_password" type="password" :label="__('Current password')" required autocomplete="current-password" viewable />
            <flux:input wire:model="password" type="password" :label="__('New password')" required autocomplete="new-password" viewable
                passwordrules="{{ \Illuminate\Validation\Rules\Password::defaults()->toPasswordRulesString() }}" />
            <flux:input wire:model="password_confirmation" type="password" :label="__('Confirm new password')" required autocomplete="new-password" viewable
                passwordrules="{{ \Illuminate\Validation\Rules\Password::defaults()->toPasswordRulesString() }}" />
            <div><flux:button type="submit" variant="primary">{{ __('Save new password') }}</flux:button></div>
        </form>
        @endif
    </x-card>
</div>
