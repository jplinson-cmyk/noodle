<div>
    @include('livewire.activities.header', ['heading' => __('Questions')])

    @if ($answered)
        <x-alert tone="warning" class="mb-4">{{ __('People have already answered. Their answers are kept, so change the wording only if the meaning stays the same.') }}</x-alert>
    @endif

    <div role="status" aria-live="polite">
        @if ($status)
            <p class="mb-4 rounded-md border border-line bg-surface px-4 py-3">{{ $status }}</p>
        @endif
    </div>

    <div class="mb-4 flex flex-wrap gap-2">
        <flux:dropdown>
            <flux:button variant="primary" icon:trailing="chevron-down" id="add-question">{{ __('Add question') }}</flux:button>
            <flux:menu>
                @foreach ($types as $key => $name)
                    <flux:menu.item wire:click="add('{{ $key }}')">{{ $name }}</flux:menu.item>
                @endforeach
            </flux:menu>
        </flux:dropdown>
        @if ($items->isNotEmpty())
            <flux:button :href="route('feedback.answer', $activity)" wire:navigate>{{ __('Preview questions') }}</flux:button>
        @endif
    </div>

    @if ($type && ! $itemId)
        <div class="mb-4">@include('livewire.feedback.item-form')</div>
    @endif

    @if ($items->isEmpty() && ! $type)
        <x-empty-state icon="megaphone" :title="__('No questions yet')">{{ __('Use "Add question", or start from a template.') }}</x-empty-state>
    @endif

    <ol class="space-y-3">
        @foreach ($items as $item)
            <li wire:key="item-{{ $item->id }}">
                @if ($itemId === $item->id)
                    @include('livewire.feedback.item-form')
                @else
                    <x-card class="flex flex-wrap items-start gap-3">
                        <div class="min-w-0 flex-1 basis-60">
                            @if ($item->label)
                                <p class="mb-1 text-sm text-muted">({{ $item->label }})</p>
                            @endif
                            @include('livewire.feedback.item', ['number' => $numbers[$item->id] ?? null, 'live' => false])
                        </div>
                        <div class="flex gap-1">
                            <flux:button size="sm" variant="ghost" icon="arrow-up" id="up-{{ $item->id }}" wire:click="move({{ $item->id }}, -1)" :aria-disabled="$loop->first ? 'true' : 'false'" class="aria-disabled:opacity-40" :aria-label="__('Move item :n up', ['n' => $loop->iteration])" />
                            <flux:button size="sm" variant="ghost" icon="arrow-down" id="down-{{ $item->id }}" wire:click="move({{ $item->id }}, 1)" :aria-disabled="$loop->last ? 'true' : 'false'" class="aria-disabled:opacity-40" :aria-label="__('Move item :n down', ['n' => $loop->iteration])" />
                            @if ($item->type !== 'page_break')
                                <flux:button size="sm" variant="ghost" icon="pencil" id="edit-{{ $item->id }}" wire:click="edit({{ $item->id }})" :aria-label="__('Edit item :n', ['n' => $loop->iteration])" />
                            @endif
                            <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $item->id }})" wire:confirm="{{ $answered ? __('Delete this item? It also disappears from the analysis.') : __('Delete this item?') }}" :aria-label="__('Delete item :n', ['n' => $loop->iteration])" />
                        </div>
                    </x-card>
                @endif
            </li>
        @endforeach
    </ol>
</div>
