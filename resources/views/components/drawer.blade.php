{{--
    A panel beside the page column: start for the course index, end for blocks.
    From 992px it is part of the page and its state is remembered. Below that it opens over the page (app.js, app.css).
--}}
@props(['side', 'label', 'open' => false])

<div class="drawer drawer-{{ $side }}" x-data="drawer(@js($side))" x-bind:data-open="open" x-on:drawer-opened.window="makeRoom($event.detail)">
    {{-- Runs before the first paint, so the page does not jump. --}}
    <script>
        (function (drawer) {
            // app.js asks again when a narrow window becomes wide.
            drawer.startsOpen = function () {
                var saved = null;
                try { saved = localStorage.getItem('drawer-{{ $side }}'); } catch (e) {}
                var other = document.querySelector('.drawer-{{ $side === 'start' ? 'end' : 'start' }}[data-open]');
                var room = matchMedia('(min-width: 87.5rem)').matches || (matchMedia('(min-width: 62rem)').matches && ! other);
                return room && (saved === null ? {{ $open ? 'true' : 'false' }} : saved === 'open');
            };
            drawer.toggleAttribute('data-open', drawer.startsOpen());
        })(document.currentScript.parentElement);
    </script>

    <button type="button" class="drawer-open-button" x-ref="opener" x-on:click="show()" aria-controls="drawer-{{ $side }}" aria-expanded="false" aria-label="{{ __('Open :name', ['name' => $label]) }}">
        <flux:icon :name="$side === 'start' ? 'list-bullet' : 'chevron-left'" variant="mini" aria-hidden="true" />
    </button>

    <div class="drawer-backdrop" x-on:click="hide()"></div>

    <aside
        id="drawer-{{ $side }}"
        class="drawer-panel"
        aria-label="{{ Str::ucfirst($label) }}"
        x-trap.inert.noscroll="open && ! wide"
        x-on:keydown.escape="wide || hide()"
    >
        <div class="flex items-center gap-2 px-4 pt-3 {{ $side === 'start' ? 'flex-row' : 'flex-row-reverse' }}">
            <div class="min-w-0 flex-1">{{ $header ?? '' }}</div>
            <button type="button" class="topbar-icon" x-ref="closer" x-on:click="hide()" aria-controls="drawer-{{ $side }}" aria-expanded="true" aria-label="{{ __('Close :name', ['name' => $label]) }}">
                <flux:icon :name="$side === 'start' ? 'chevron-left' : 'chevron-right'" variant="mini" aria-hidden="true" />
            </button>
        </div>
        <div class="p-4">{{ $slot }}</div>
    </aside>
</div>
