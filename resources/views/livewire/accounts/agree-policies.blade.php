<div class="max-w-2xl">
    <x-page-header :title="__('Policies')">
        @if ($policies->isNotEmpty())
            {{ __('Please read these and agree to them before you go on.') }}
        @endif
    </x-page-header>

    @if ($policies->isEmpty())
        <x-empty-state icon="check-circle" :title="__('You have agreed to every policy')">
            <x-slot:actions><flux:button variant="primary" :href="route('dashboard')">{{ __('Continue') }}</flux:button></x-slot:actions>
        </x-empty-state>
    @else
        <form wire:submit="save" class="flex flex-col gap-4">
            @foreach ($policies as $policy)
                <x-card wire:key="policy-{{ $policy->id }}">
                    <h2 class="text-lg font-bold">{{ $policy->title }} @if ($policy->optional)<x-badge>{{ __('Optional') }}</x-badge>@endif</h2>
                    @if ($policy->summary)
                        <x-markdown :text="$policy->summary" class="mt-2" />
                    @endif
                    <details class="mt-3">
                        <summary class="cursor-pointer text-accent-content">{{ __('Read the full text of :title', ['title' => $policy->title]) }}</summary>
                        <div class="mt-3 max-h-96 overflow-y-auto rounded-md border border-line p-4" tabindex="0" role="region" aria-label="{{ $policy->title }}">
                            <x-markdown :text="$policy->body" />
                        </div>
                    </details>
                    <flux:checkbox class="mt-4" wire:model="agreed.{{ $policy->id }}" :label="__('I have read this and I agree: :title', ['title' => $policy->title])" />
                </x-card>
            @endforeach

            <flux:error name="agreed" />
            <div class="flex flex-wrap gap-2">
                <flux:button type="submit" variant="primary">{{ __('Continue') }}</flux:button>
                <flux:button variant="ghost" wire:click="decline" wire:confirm="{{ __('You cannot use the site without agreeing. Log out now?') }}">{{ __('I do not agree') }}</flux:button>
            </div>
        </form>
    @endif
</div>
