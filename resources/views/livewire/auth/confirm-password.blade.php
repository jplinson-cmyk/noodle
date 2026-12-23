<x-layouts::auth :title="__('Confirm your password')">
    <div class="flex flex-col gap-6">
        <x-auth-header :title="__('Confirm your password')" :description="__('This keeps your account safe. We ask before showing security settings.')" />

        <x-auth-session-status :status="session('status')" />

        <form method="POST" action="{{ route('password.confirm.store') }}" class="flex flex-col gap-6">
            @csrf

            <flux:input name="password" :label="__('Password')" type="password" required autofocus autocomplete="current-password" viewable />

            <flux:button variant="primary" type="submit" class="w-full" data-test="confirm-password-button">{{ __('Continue') }}</flux:button>
        </form>
    </div>
</x-layouts::auth>
