<div>
    @include('livewire.activities.header', ['heading' => $name])

    <x-card>
        <dl class="space-y-6">
            <div>
                <dt class="text-sm text-muted">{{ __('Date') }}</dt>
                <dd>
                    @if ($response->user_id)
                        <x-datetime :value="$response->submitted_at" />
                    @else
                        {{ __('Not shown') }}
                    @endif
                </dd>
            </div>
            @foreach ($items as $item)
                <div>
                    <dt class="font-medium"><x-markdown :text="$item->prompt" /></dt>
                    <dd class="mt-1 whitespace-pre-line wrap-anywhere">{{ $texts[$item->id] ?? '-' }}</dd>
                </div>
            @endforeach
        </dl>
    </x-card>

    <x-sticky-footer>
        <div class="flex w-full items-center justify-between gap-2">
            <flux:button icon="chevron-left" :href="$before ? route('feedback.response', [$activity, $before]) : null" :disabled="! $before" wire:navigate :aria-label="__('Previous response')" />
            <div class="flex gap-2">
                <flux:button :href="route('feedback.responses', $activity)" wire:navigate>{{ __('All responses') }}</flux:button>
                @can('update', $activity)
                    <flux:button variant="danger" wire:click="delete" wire:confirm="{{ __('Delete this response? You cannot get it back.') }}">{{ __('Delete') }}</flux:button>
                @endcan
            </div>
            <flux:button icon="chevron-right" :href="$after ? route('feedback.response', [$activity, $after]) : null" :disabled="! $after" wire:navigate :aria-label="__('Next response')" />
        </div>
    </x-sticky-footer>
</div>
