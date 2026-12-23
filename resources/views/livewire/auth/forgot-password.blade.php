<x-layouts::auth :title="__('Forgot your password?')">
    <div class="flex flex-col gap-6">
        <x-auth-header :title="__('Forgot your password?')" :description="__('Enter your email address and we will send you a link to choose a new one.')" />

        <x-auth-session-status :status="session('status')" />

        <form method="POST" action="{{ route('password.email') }}" class="flex flex-col gap-6">
            @csrf

            <flux:input name="email" :label="__('Email address')" :value="old('email')" type="email" required autofocus autocomplete="username" />

            <flux:button variant="primary" type="submit" class="w-full" data-test="email-password-reset-link-button">{{ __('Send the link') }}</flux:button>
        </form>

        <p class="text-sm text-muted"><flux:link :href="route('login')" wire:navigate>{{ __('Back to log in') }}</flux:link></p>
    </div>
</x-layouts::auth>
