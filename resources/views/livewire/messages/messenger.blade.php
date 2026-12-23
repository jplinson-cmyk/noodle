{{-- One pane at a time in the drawer and on a phone. Side by side on the full page. --}}
<div @class(['flex h-full flex-col' => $drawer])
    x-data x-on:conversation-opened="$nextTick(() => { const list = $el.querySelector('[data-messages]'); if (list) list.scrollTop = list.scrollHeight })"
    x-init="$nextTick(() => { const list = $el.querySelector('[data-messages]'); if (list) list.scrollTop = list.scrollHeight })">
    @if ($drawer)
        <div class="flex h-14 shrink-0 items-center gap-1 border-b border-line ps-4 pe-12">
            <h2 class="flex-1 text-xl/6 font-bold">{{ __('Messages') }}</h2>
            <flux:button size="sm" variant="ghost" icon="arrows-pointing-out" :href="route('messages.index')" wire:navigate :aria-label="__('Open the full page')" :title="__('See all')" />
            <flux:button size="sm" variant="ghost" icon="cog-6-tooth" :href="route('preferences.messaging')" wire:navigate :aria-label="__('Message preferences')" :title="__('Message preferences')" />
        </div>
    @else
        <x-page-header :title="__('Messages')">
            <x-slot:actions>
                <flux:button icon="cog-6-tooth" :href="route('preferences.messaging')" wire:navigate :aria-label="__('Message preferences')" :title="__('Message preferences')" />
            </x-slot:actions>
        </x-page-header>
    @endif

    <div @class([
        'flex min-h-0 flex-1 flex-col' => $drawer,
        'flex h-[70dvh] min-h-96 overflow-hidden rounded-md border border-line bg-surface' => ! $drawer,
    ])>
        @if (! $drawer || ! $open)
            <div @class([
                'min-h-0 flex-1 overflow-y-auto' => $drawer,
                'w-full shrink-0 overflow-y-auto md:w-72 md:border-e md:border-line' => ! $drawer,
                'max-md:hidden' => ! $drawer && $open,
            ]) @unless ($open) wire:poll.visible.30s @endunless>
                @include('livewire.messages.list')
            </div>
        @endif

        @if ($open)
            <section aria-label="{{ __('Conversation') }}" class="flex min-h-0 min-w-0 flex-1 flex-col" wire:poll.visible.10s wire:key="conversation-{{ $open->id }}">
                @include('livewire.messages.conversation')
            </section>
        @elseif (! $drawer)
            <p class="flex flex-1 items-center justify-center p-6 text-center text-muted max-md:hidden">{{ __('Choose a conversation, or search for a person to write to.') }}</p>
        @endif
    </div>
</div>
