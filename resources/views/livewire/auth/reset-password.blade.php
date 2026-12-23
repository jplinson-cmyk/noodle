<x-layouts::auth :title="__('Choose a new password')">
    <div class="flex flex-col gap-6">
        <x-auth-header :title="__('Choose a new password')" :description="__('You will use it the next time you log in.')" />

        <x-auth-session-status :status="session('status')" />

        <form method="POST" action="{{ route('password.update') }}" class="flex flex-col gap-6">
            @csrf
            <input type="hidden" name="token" value="{{ request()->route('token') }}">

            <flux:input name="email" value="{{ old('email', request('email')) }}" :label="__('Email address')" type="email" required autocomplete="username" />

            <flux:input
                name="password"
                :label="__('New password')"
                type="password"
                required
                autocomplete="new-password"
                passwordrules="{{ \Illuminate\Validation\Rules\Password::defaults()->toPasswordRulesString() }}"
                viewable
            />

            <flux:input
                name="password_confirmation"
                :label="__('Confirm new password')"
                type="password"
                required
                autocomplete="new-password"
                passwordrules="{{ \Illuminate\Validation\Rules\Password::defaults()->toPasswordRulesString() }}"
                viewable
            />

            <flux:button type="submit" variant="primary" class="w-full" data-test="reset-password-button">{{ __('Save new password') }}</flux:button>
        </form>
    </div>
</x-layouts::auth>
