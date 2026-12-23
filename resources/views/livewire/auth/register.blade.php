{{-- The framework's own switch is read from cached config, so the live setting is checked here and in CreateNewUser. --}}
@php abort_unless(\App\Settings\Settings::get('registration_open'), 404) @endphp
<x-layouts::auth :title="__('Create an account')">
    <div class="flex flex-col gap-6">
        <x-auth-header :title="__('Create an account')" :description="__('We will email you a link to confirm your address.')" />

        @if ($notice = \App\Settings\Settings::get('registration_notice'))
            <x-markdown :text="$notice" />
        @endif

        <form method="POST" action="{{ route('register.store') }}" class="flex flex-col gap-6">
            @csrf

            <flux:input name="name" :label="__('Full name')" :value="old('name')" type="text" required autofocus autocomplete="name" />

            <flux:input name="email" :label="__('Email address')" :value="old('email')" type="email" required autocomplete="username" />

            <flux:input
                name="password"
                :label="__('Password')"
                type="password"
                required
                autocomplete="new-password"
                passwordrules="{{ \Illuminate\Validation\Rules\Password::defaults()->toPasswordRulesString() }}"
                viewable
            />

            <flux:input
                name="password_confirmation"
                :label="__('Confirm password')"
                type="password"
                required
                autocomplete="new-password"
                passwordrules="{{ \Illuminate\Validation\Rules\Password::defaults()->toPasswordRulesString() }}"
                viewable
            />

            <flux:button type="submit" variant="primary" class="w-full" data-test="register-user-button">{{ __('Create account') }}</flux:button>
        </form>

        <p class="text-sm text-muted">{{ __('Already have an account?') }} <flux:link :href="route('login')" wire:navigate>{{ __('Log in') }}</flux:link></p>
    </div>
</x-layouts::auth>
