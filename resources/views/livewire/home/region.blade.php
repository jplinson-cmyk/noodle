{{-- The blocks of one region. Dragging by the handle and the menu do the same thing. --}}
@php $added = App\Support\Modules::get('blocks'); @endphp
<div class="flex flex-col gap-4" @if ($editMode) wire:sort="dropBlock" @endif>
    @foreach ($blocks as $block)
        @continue(! $editMode && $block->type === 'text' && blank($block->config['body'] ?? '')) {{-- nothing written yet --}}
        @php $name = $block->type === 'text' && filled($block->config['title'] ?? '') ? $block->config['title'] : $types[$block->type]; @endphp
        <div wire:key="{{ $region }}-{{ $block->key() }}" @if ($editMode) wire:sort:item="{{ $block->key() }}" @endif class="relative {{ $editMode ? '[&_section>header]:pe-24' : '' }}">
            @if ($editMode)
                <div class="absolute end-2 top-2 z-10 flex items-center">
                    <span wire:sort:handle title="{{ __('Drag to move') }}" aria-hidden="true" class="flex size-8 cursor-move items-center justify-center text-muted"><flux:icon.arrows-pointing-out variant="micro" class="rotate-45" /></span>
                    <flux:dropdown position="bottom" align="end">
                        <flux:button size="sm" variant="ghost" icon="cog-6-tooth" :aria-label="__('Actions for the :block block', ['block' => $name])" />
                        <flux:menu>
                            @if ($block->type === 'text')
                                <flux:menu.item icon="pencil-square" wire:click="editText('{{ $block->key() }}')">{{ __('Configure') }}</flux:menu.item>
                            @endif
                            <flux:menu.item icon="arrow-up" wire:click="stepBlock('{{ $block->key() }}', -1)" :disabled="$loop->first">{{ __('Move up') }}</flux:menu.item>
                            <flux:menu.item icon="arrow-down" wire:click="stepBlock('{{ $block->key() }}', 1)" :disabled="$loop->last">{{ __('Move down') }}</flux:menu.item>
                            <flux:menu.item icon="arrows-right-left" wire:click="switchBlock('{{ $block->key() }}')">{{ $region === 'main' ? __('Move to the side') : __('Move to the main column') }}</flux:menu.item>
                            <flux:menu.item icon="trash" variant="danger" wire:click="askRemove('{{ $block->key() }}')">{{ __('Delete') }}</flux:menu.item>
                        </flux:menu>
                    </flux:dropdown>
                </div>
            @endif
            @livewire(App\Personal\DashboardLayout::component($block->type), match (true) {
                $block->type === 'text' => ['config' => $block->config ?? []],
                isset($added[$block->type]) => ['lazy' => true], // so a slow plugin does not hold up the page
                default => [],
            }, key($region.$block->key().($block->type === 'text' ? $block->updated_at->timestamp : '')))
        </div>
    @endforeach
    @if ($blocks->isEmpty() && $editMode)
        <p class="rounded-md border border-dashed border-line-strong p-4 text-center text-muted">{{ __('No blocks here.') }}</p>
    @endif
</div>

@if ($editMode)
    <flux:modal name="text-block-{{ $region }}" class="w-full max-w-2xl" :aria-label="__('Configure the text block')">
        <form wire:submit="saveText" class="flex flex-col gap-5">
            <h2 class="pe-8 text-xl font-bold">{{ __('Configure the text block') }}</h2>
            <flux:input wire:model="textTitle" :label="__('Title')" maxlength="100" />
            <x-markdown-editor :label="__('Content')" wire:model="textBody" id="text-block-body-{{ $region }}" />
            <div class="flex justify-end gap-2">
                <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
                <flux:button type="submit" variant="primary">{{ __('Save') }}</flux:button>
            </div>
        </form>
    </flux:modal>

    <flux:modal name="remove-block-{{ $region }}" class="max-w-md" :aria-label="__('Delete block')">
        @php $doomed = $blocks->first(fn ($block) => $block->key() === $editing); @endphp
        <h2 class="pe-8 text-xl font-bold">{{ __('Delete block') }}</h2>
        <p class="my-4 wrap-anywhere">{{ __('Delete the :block block from your dashboard?', ['block' => ($doomed->config['title'] ?? '') ?: ($types[$doomed->type ?? ''] ?? '')]) }}</p>
        <div class="flex justify-end gap-2">
            <flux:modal.close><flux:button>{{ __('Cancel') }}</flux:button></flux:modal.close>
            <flux:button variant="danger" wire:click="removeBlock('{{ $editing }}')">{{ __('Delete') }}</flux:button>
        </div>
    </flux:modal>
@endif
