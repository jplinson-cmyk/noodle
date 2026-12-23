<x-layouts::auth :title="__('Check your email')">
    <div class="flex flex-col gap-6">
        <x-auth-header :title="__('Check your email')" :description="__('We sent a link to :email. Open it to confirm your address.', ['email' => auth()->user()->email])" />

        @if (session('status') == 'verification-link-sent')
            <x-auth-session-status :status="__('We sent a new link.')" />
        @endif

        <div class="flex flex-wrap items-center gap-3">
            <form method="POST" action="{{ route('verification.send') }}">
                @csrf
                <flux:button type="submit" variant="primary">{{ __('Send the link again') }}</flux:button>
            </form>

            @unless (auth()->user()->must_change_password)
                <flux:button variant="ghost" :href="route('profile.edit')" wire:navigate>{{ __('Change my email address') }}</flux:button>
            @endunless

            <form method="POST" action="{{ route('logout') }}">
                @csrf
                <flux:button variant="ghost" type="submit" data-test="logout-button">{{ __('Log out') }}</flux:button>
            </form>
        </div>
    </div>
</x-layouts::auth>
