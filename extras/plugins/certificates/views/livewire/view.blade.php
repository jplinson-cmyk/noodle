<div class="space-y-6">
    @if ($issued?->withdrawn_at)
        <x-alert tone="warning">{{ __('Your certificate was withdrawn. Ask your teacher if you have a question about it.') }}</x-alert>
    @elseif ($issued)
        <x-empty-state icon="trophy" :title="__('You have your certificate')">
            {{ __('You received it on :date. Open it to print it or to save it as a PDF.', ['date' => $issued->day()]) }}
            <x-slot:actions>
                <flux:button variant="primary" icon="printer" :href="route('certificates.print', $issued)">{{ __('Open my certificate') }}</flux:button>
                <flux:button :href="route('certificates.mine')" wire:navigate>{{ __('My certificates') }}</flux:button>
            </x-slot:actions>
        </x-empty-state>
    @elseif ($learner && ! $earned)
        <x-empty-state icon="trophy" :title="__('Not yet')">{{ __('You get your certificate when you have finished this course. It is then made by itself and you get a message.') }}</x-empty-state>
    @elseif ($learner && $open)
        <x-empty-state icon="trophy" :title="__('Your certificate is waiting for you')">
            {{ __('It will have the name of your account on it: :name.', ['name' => auth()->user()->name]) }}
            <x-slot:actions><flux:button variant="primary" wire:click="claim">{{ __('Get my certificate') }}</flux:button></x-slot:actions>
        </x-empty-state>
    @elseif ($learner)
        <x-empty-state icon="trophy" :title="__('You have no certificate')" />
    @elseif ($example)
        <section class="space-y-3" aria-labelledby="certificate-example">
            <h2 id="certificate-example" class="text-xl/6 font-bold">{{ __('Example') }}</h2>
            <p class="text-muted">{{ __('This is what students get, here with your own name and a made-up grade. The code on it is not real.') }}</p>
            <div class="border border-line">
                @include('certificates::sheet', ['issued' => $example, 'level' => 3])
            </div>
        </section>
    @else
        <x-empty-state icon="trophy" :title="__('Only students of this course get this certificate')" />
    @endif
</div>
