{{--
    The row of links under a page title. items: [['label', 'url', 'current', 'more' => true to sit in More]].
    What does not fit moves into More (app.js). wire:ignore: a Livewire update has a different route, so re-rendering would drop the current item.
--}}
@props(['items', 'label' => __('Sections of this page'), 'max' => 5, 'bare' => false])

@php
    $items = collect($items);
    $row = $items->reject(fn (array $item) => $item['more'] ?? false)->take($max)->values();
    $rest = $items->reject(fn (array $item) => $row->contains($item))->values();
@endphp

<nav wire:ignore x-data="tabRow" aria-label="{{ $label }}" {{ $attributes->class(['min-w-0', 'mb-4 border-b border-line pb-2' => ! $bare]) }}>
    <ul x-ref="row" class="-m-1 flex gap-1 overflow-x-auto p-1">
        @foreach ($row as $item)
            <li data-tab class="shrink-0">
                <a href="{{ $item['url'] }}" @unless ($item['external'] ?? false) wire:navigate @endunless @if ($item['new_tab'] ?? false) target="_blank" rel="noopener" @endif class="pill" @if ($item['current'] ?? false) aria-current="page" @endif>{{ $item['label'] }}</a>
            </li>
        @endforeach
        <li x-ref="more" class="shrink-0" @if ($rest->isEmpty()) hidden @endif>
            <flux:dropdown position="bottom" align="end">
                <button type="button" x-ref="moreButton" class="pill">
                    {{ __('More') }}
                    <flux:icon.chevron-down variant="micro" aria-hidden="true" />
                </button>
                <flux:menu>
                    @foreach ($row->concat($rest) as $item)
                        <flux:menu.item :href="$item['url']" :wire:navigate="! ($item['external'] ?? false)" :target="($item['new_tab'] ?? false) ? '_blank' : null" data-more-item="{{ $loop->index }}" :hidden="$loop->index < $row->count()" :aria-current="($item['current'] ?? false) ? 'page' : null">{{ $item['label'] }}</flux:menu.item>
                    @endforeach
                </flux:menu>
            </flux:dropdown>
        </li>
    </ul>
</nav>
