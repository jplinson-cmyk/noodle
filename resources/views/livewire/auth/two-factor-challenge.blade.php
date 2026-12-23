{{-- The second step of logging in. One field at a time: the app's code, or a recovery code. --}}
<x-layouts::auth :title="__('Two-step sign-in')">
    <div class="flex flex-col gap-6" x-data="{ recovery: @js($errors->has('recovery_code')) }">
        <x-auth-header :title="__('Two-step sign-in')" :description="__('Your password is right. One more step.')" />

        <form method="POST" action="{{ route('two-factor.login.store') }}" class="flex flex-col gap-6" x-show="! recovery">
            @csrf
            <flux:input name="code" :label="__('Code from your authenticator app')" inputmode="numeric" autocomplete="one-time-code" maxlength="20" required autofocus />
            <flux:button type="submit" variant="primary" class="w-full">{{ __('Continue') }}</flux:button>
        </form>

        <form method="POST" action="{{ route('two-factor.login.store') }}" class="flex flex-col gap-6" x-show="recovery" x-cloak>
            @csrf
            <flux:input name="recovery_code" x-ref="recovery" :label="__('Recovery code')" :description="__('One of the codes you saved when you set this up. Each works once.')" autocomplete="off" required />
            <flux:button type="submit" variant="primary" class="w-full">{{ __('Continue') }}</flux:button>
        </form>

        <button type="button" class="w-fit cursor-pointer text-accent-content hover:underline" x-on:click="recovery = ! recovery"
            x-text="recovery ? @js(__('Use the app instead')) : @js(__('I do not have my phone'))">{{ __('I do not have my phone') }}</button>
        <a href="{{ route('login') }}" class="w-fit text-accent-content hover:underline">{{ __('Back to log in') }}</a>
    </div>
</x-layouts::auth>
