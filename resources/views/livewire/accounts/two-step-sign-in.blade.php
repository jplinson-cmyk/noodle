<div class="max-w-2xl">
    <x-page-header :title="__('Two-step sign-in')">
        {{ __('After your password you also type a code from an app on your phone. Someone who learns your password still cannot get in.') }}
    </x-page-header>

    @if (! $on && $required)
        <x-alert tone="warning" class="mb-4">{{ __('This site asks you to use two-step sign-in. Set it up to go on.') }}</x-alert>
    @endif

    <x-card>
        @if ($on)
            <div class="flex flex-col gap-6">
                <p class="flex flex-wrap items-center gap-2"><x-badge tone="success">{{ __('On') }}</x-badge> {{ __('You need your phone each time you log in.') }}</p>

                <section class="flex flex-col gap-3">
                    <h2 class="text-lg font-bold">{{ __('Recovery codes') }}</h2>
                    <p class="text-muted">{{ __('Each code lets you in once if you do not have your phone. Keep them somewhere safe, such as a password manager.') }}</p>
                    @if ($codes)
                        <ul class="grid gap-2 rounded-md bg-sunk p-4 font-mono sm:grid-cols-2" aria-label="{{ __('Recovery codes') }}">
                            @foreach ($codes as $recoveryCode)
                                <li class="select-all">{{ $recoveryCode }}</li>
                            @endforeach
                        </ul>
                        <div class="flex flex-wrap gap-2">
                            <flux:button wire:click="newCodes" wire:confirm="{{ __('Make new codes? The old ones stop working.') }}">{{ __('Make new codes') }}</flux:button>
                            <flux:button variant="primary" :href="route('dashboard')">{{ __('I have saved them, continue') }}</flux:button>
                        </div>
                    @else
                        <div><flux:button wire:click="revealCodes">{{ __('Show my recovery codes') }}</flux:button></div>
                    @endif
                </section>

                @if ($required)
                    <section class="flex flex-col gap-3">
                        <h2 class="text-lg font-bold">{{ __('New phone') }}</h2>
                        <p class="text-muted">{{ __('This site asks you to use two-step sign-in, so it stays on. You can move it to another phone.') }}</p>
                        <div><flux:button wire:click="turnOff" wire:confirm="{{ __('Set it up again now? Your old phone and recovery codes stop working at once, and the site opens again when the new phone is set up.') }}">{{ __('Use another phone') }}</flux:button></div>
                    </section>
                @else
                    <div>
                        <flux:modal.trigger name="two-step-off"><flux:button variant="danger">{{ __('Turn off two-step sign-in') }}</flux:button></flux:modal.trigger>
                    </div>
                    <flux:modal name="two-step-off" class="max-w-md" :aria-label="__('Turn off two-step sign-in')">
                        <div class="flex flex-col gap-4">
                            <h2 class="text-lg font-bold">{{ __('Turn off two-step sign-in?') }}</h2>
                            <p>{{ __('Your password alone will then be enough to log in.') }}</p>
                            <div class="flex justify-end gap-2">
                                <flux:modal.close><flux:button variant="ghost">{{ __('Keep it on') }}</flux:button></flux:modal.close>
                                <flux:button variant="danger" wire:click="turnOff">{{ __('Turn off') }}</flux:button>
                            </div>
                        </div>
                    </flux:modal>
                @endif
            </div>
        @elseif ($qrCode)
            <ol class="flex list-decimal flex-col gap-6 ps-5">
                <li>
                    <p>{{ __('Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or your password manager.') }}</p>
                </li>
                <li>
                    <p>{{ __('Scan this picture with it.') }}</p>
                    <div class="mt-3 w-fit rounded-md border border-line bg-white p-3" role="img" aria-label="{{ __('QR code for your authenticator app') }}">{!! $qrCode !!}</div>
                    <p class="mt-3 text-muted">{{ __('Cannot scan it? Type this key into the app instead:') }}</p>
                    <p class="mt-1 font-mono wrap-anywhere select-all">{{ $secret }}</p>
                </li>
                <li>
                    <form wire:submit="confirm" class="flex max-w-xs flex-col gap-4">
                        <flux:input wire:model="code" :label="__('Type the 6 digits the app shows')" inputmode="numeric" autocomplete="one-time-code" maxlength="20" required />
                        <div class="flex flex-wrap gap-2">
                            <flux:button type="submit" variant="primary">{{ __('Turn on') }}</flux:button>
                            <flux:button wire:click="cancel">{{ __('Cancel') }}</flux:button>
                        </div>
                    </form>
                </li>
            </ol>
        @else
            <p class="mb-4 flex flex-wrap items-center gap-2"><x-badge>{{ __('Off') }}</x-badge> {{ __('You log in with your password only.') }}</p>
            <flux:button variant="primary" wire:click="start">{{ __('Set up two-step sign-in') }}</flux:button>
        @endif
    </x-card>
</div>
