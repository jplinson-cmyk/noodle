<div>
    @include('livewire.activities.header', ['heading' => __('Mark essays')])

    <div class="mb-4"><x-toggle :label="__('Only essays without a mark')" wire:model.live="onlyWaiting" /></div>

    @if ($essays->isEmpty())
        <x-empty-state icon="check-circle" :title="$onlyWaiting ? __('No essays are waiting') : __('No essays yet')" />
    @endif

    <ul class="space-y-4">
        @foreach ($essays as $essay)
            <li wire:key="essay-{{ $essay->id }}">
                <x-card class="space-y-4">
                    <div>
                        <h3 class="text-xl/6 font-bold">{{ $essay->attempt->user->name }}</h3>
                        <p class="mt-1 text-sm text-muted">{{ $essay->page->title }}, <x-datetime :value="$essay->created_at" /></p>
                    </div>
                    <p class="whitespace-pre-line wrap-anywhere">{{ $essay->response['texts'][0] ?? '' }}</p>

                    @if ($answerId === $essay->id)
                        <form wire:submit="save" class="space-y-4 border-t border-line pt-4">
                            <flux:input wire:model="points" inputmode="decimal" class="max-w-40" :label="__('Points out of :max', ['max' => (float) $essay->max_points])" autofocus />
                            <x-markdown-editor wire:model="feedback" rows="4" :label="__('Comment')" />
                            <div class="flex gap-2">
                                <flux:button type="submit" variant="primary">{{ __('Save mark') }}</flux:button>
                                <flux:button wire:click="close">{{ __('Cancel') }}</flux:button>
                            </div>
                        </form>
                    @else
                        <div class="flex flex-wrap items-center gap-3 border-t border-line pt-4">
                            @if ($essay->points !== null)
                                <span>{{ __(':points of :max points', ['points' => (float) $essay->points, 'max' => (float) $essay->max_points]) }}</span>
                            @endif
                            <flux:button wire:click="mark({{ $essay->id }})" :aria-label="__('Mark the essay by :name', ['name' => $essay->attempt->user->name])">{{ $essay->points === null ? __('Mark') : __('Change mark') }}</flux:button>
                        </div>
                    @endif
                </x-card>
            </li>
        @endforeach
    </ul>
    <flux:pagination :paginator="$essays" class="mt-4" />
</div>
