<x-layouts::auth :title="__('Choose a password')">
    <div class="flex flex-col gap-6">
        @if ($invited)
            <x-auth-header :title="__('Welcome, :name', ['name' => $invited->name])" :description="__('Choose a password for :email.', ['email' => $invited->email])" />

            <form method="POST" action="{{ $url }}" class="flex flex-col gap-6">
                @csrf
                <input type="hidden" name="username" value="{{ $invited->email }}" autocomplete="username">
                <flux:input name="password" type="password" :label="__('Password')" required autofocus autocomplete="new-password" viewable />
                <flux:input name="password_confirmation" type="password" :label="__('Password again')" required autocomplete="new-password" viewable />
                <flux:button type="submit" variant="primary" class="w-full">{{ __('Set password') }}</flux:button>
            </form>
        @else
            <x-auth-header :title="__('This invitation no longer works')" :description="__('It may be too old, already used or replaced by a newer one. Ask your administrator to send a new invitation.')" />
            <flux:button :href="route('login')" class="w-full">{{ __('Go to sign in') }}</flux:button>
        @endif
    </div>
</x-layouts::auth>
