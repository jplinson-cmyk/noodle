<div>
    <x-page-header :title="__('Test outgoing email')" :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => __('Server'), 'url' => route('admin.index', ['tab' => 'server'])],
        ['label' => __('Test outgoing email'), 'url' => null],
    ]" />

    @unless ($sends)
        <x-alert tone="warning" class="mb-6 max-w-3xl">{{ __('This server does not send email yet. Messages only go to a log file. Set the mail connection in the .env file on the server.') }}</x-alert>
    @endunless

    <x-card class="max-w-3xl">
        <dl class="mb-6 grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
            @foreach ($facts as $label => $value)
                <dt class="font-bold">{{ $label }}</dt>
                <dd class="wrap-anywhere">{{ $value }}</dd>
            @endforeach
        </dl>

        <div aria-live="polite">
            @if ($result)
                <x-alert :tone="$result['tone']" class="mb-4">{{ $result['text'] }}</x-alert>
            @endif
        </div>

        <div class="flex flex-wrap gap-3">
            <flux:button variant="primary" wire:click="sendTest">{{ __('Send a test email to :address', ['address' => auth()->user()->email]) }}</flux:button>
            @if (Route::has('admin.settings.page'))
                <flux:button variant="ghost" :href="route('admin.settings.page', 'email')" wire:navigate>{{ __('Change the sender') }}</flux:button>
            @endif
        </div>
    </x-card>
</div>
