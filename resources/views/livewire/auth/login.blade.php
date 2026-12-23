<x-layouts::auth :title="__('Log in')">
    <div class="flex flex-col gap-6">
        <x-auth-header :title="__('Log in to :site', ['site' => \App\Settings\Settings::get('site_name')])" />

        <x-auth-session-status :status="session('status')" />

        {{-- One message for both fields, so it never says which of the two was wrong. --}}
        @if ($errors->any())
            <x-alert tone="danger" role="alert" tabindex="-1" x-data x-init="$el.focus()">{{ $errors->first() }}</x-alert>
        @elseif (request()->hasCookie('noodle_signed_in') && ! session('status'))
            <x-alert tone="neutral">{{ __('Your session has ended. Log in again to carry on.') }}</x-alert>
        @endif

        @if ($notice = \App\Settings\Settings::get('login_instructions'))
            <x-markdown :text="$notice" />
        @endif

        <form method="POST" action="{{ route('login.store') }}" class="flex flex-col gap-6">
            @csrf

            {{-- The message sits in the box above, so these fields do not repeat it. --}}
            <flux:field>
                <flux:label>{{ __('Email address') }}</flux:label>
                <flux:input name="email" :value="old('email')" type="email" icon="envelope" required :autofocus="$errors->isEmpty()" autocomplete="username" />
            </flux:field>

            <flux:field>
                <flux:label>{{ __('Password') }}</flux:label>
                <flux:input name="password" type="password" icon="lock-closed" required autocomplete="current-password" viewable />
            </flux:field>

            <flux:checkbox name="remember" :label="__('Keep me logged in on this device')" :checked="old('remember')" />

            <flux:button variant="primary" type="submit" class="w-full" data-test="login-button">{{ __('Log in') }}</flux:button>
        </form>

        <a href="{{ route('password.request') }}" wire:navigate class="w-fit text-accent-content hover:underline">{{ __('Forgot your password?') }}</a>

        @if (\App\Settings\Settings::get('registration_open'))
            <div class="border-t border-line pt-6">
                <h2 class="text-xl/6 font-bold">{{ __('Is this your first time here?') }}</h2>
                <flux:button :href="route('register')" class="mt-3 w-full" wire:navigate>{{ __('Create an account') }}</flux:button>
            </div>
        @endif
    </div>
</x-layouts::auth>
