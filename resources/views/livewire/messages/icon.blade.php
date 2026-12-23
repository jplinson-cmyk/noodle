{{-- x-persist keeps this element when another page opens, and with it the drawer, the open conversation and a half-written message. --}}
<div x-persist="messages" class="shrink-0" @if ($enabled) wire:poll.60s @else hidden @endif
    x-data="{
        open: false,
        show() { this.open = true; this.$nextTick(() => this.$refs.panel.focus()) },
        hide() { this.open = false; this.$nextTick(() => this.$refs.button.focus()) },
    }"
    {{-- On a phone the drawer covers the page that was asked for, and the Messages page shows the same list itself. --}}
    x-on:livewire:navigated.window="if (innerWidth < 640 || location.pathname.startsWith({{ Js::from(route('messages.index', absolute: false)) }})) open = false">
    @if ($enabled)
        <button type="button" class="topbar-icon" x-ref="button" wire:click="show" x-on:click="open ? hide() : show()" x-bind:aria-expanded="open" aria-controls="messages-drawer" aria-label="{{ trans_choice('{0} Messages|{1} Messages, :count unread conversation|[2,*] Messages, :count unread conversations', $unread) }}">
            <flux:icon.chat-bubble-oval-left aria-hidden="true" />
            @if ($unread)
                <span aria-hidden="true" class="absolute end-0 top-0 min-w-4.5 rounded-full bg-yolk px-1 text-center text-[0.6875rem] leading-4.5 font-semibold text-yolk-ink tabular-nums">{{ $unread > 99 ? '99+' : $unread }}</span>
            @endif
        </button>

        {{-- Not a modal dialog: the page beside it stays usable. --}}
        <section id="messages-drawer" x-ref="panel" x-show="open" x-cloak tabindex="-1" aria-label="{{ __('Messages') }}" x-on:keydown.escape="$el.querySelector(':popover-open') || hide()"
            class="fixed end-0 top-(--topbar) bottom-0 z-50 w-full border-s border-line bg-surface shadow-lg sm:w-96">
            <div class="absolute end-2 top-2">
                <button type="button" class="topbar-icon" x-on:click="hide()" aria-label="{{ __('Close messages') }}"><flux:icon.x-mark aria-hidden="true" /></button>
            </div>
            @if ($opened)
                <livewire:messages.messenger :drawer="true" key="drawer" />
            @else
                <p class="p-6 text-muted" role="status">{{ __('Loading') }}</p>
            @endif
        </section>
    @endif
</div>
