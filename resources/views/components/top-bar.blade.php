{{-- Every page's bar: links left, tools right. canEdit shows the Edit mode switch, course the choice to switch role. --}}
@props(['course' => null, 'canEdit' => false])

@php
    $user = auth()->user();
    $links = [
        ...\App\Support\Navigation::primary($user),
        ...array_map(fn (array $link) => $link + ['external' => true], \App\Settings\Settings::get('custom_menu') ?: []),
    ];
    $editing = \App\Support\EditMode::on();
    $colourModes = \App\Settings\Settings::get('colour_modes');
@endphp

<header class="topbar">
    <button type="button" class="topbar-icon -ms-2 md:hidden" x-data x-on:click="$flux.modal('site-menu').show()" aria-label="{{ __('Open menu') }}">
        <flux:icon.bars-3 aria-hidden="true" />
    </button>

    <x-app-logo :href="route('home')" class="md:me-2" compact />

    <div class="min-w-0 flex-1 max-md:hidden">
        <x-tabs :items="$links" :label="__('Site')" :max="10" bare />
    </div>
    <div class="flex-1 md:hidden"></div>

    @if ($user)
        {{-- On a phone the icon opens the same field across the whole bar. --}}
        <div class="contents" x-data="{ search: false }" x-on:keydown.escape="search && $refs.close.click()">
            <form role="search" action="{{ route('courses.index') }}" class="flex shrink-0 items-center gap-1 max-md:absolute max-md:inset-0 max-md:z-10 max-md:hidden max-md:bg-surface max-md:px-3 md:w-40 lg:w-44 xl:w-60" x-bind:class="{ 'max-md:hidden': ! search }">
                <span class="relative min-w-0 flex-1">
                    <flux:icon.magnifying-glass variant="mini" class="pointer-events-none absolute start-2.5 top-2.5 text-muted" aria-hidden="true" />
                    <input type="search" name="search" maxlength="100" placeholder="{{ __('Search') }}" aria-label="{{ __('Search courses') }}" x-ref="field" class="h-10 w-full rounded-lg border border-line-strong bg-surface ps-9 pe-2 text-ink placeholder:text-muted">
                </span>
                <button type="button" x-ref="close" x-on:click="search = false; $nextTick(() => $refs.open.focus())" class="topbar-icon md:hidden" aria-label="{{ __('Close search') }}">
                    <flux:icon.x-mark aria-hidden="true" />
                </button>
            </form>
            <button type="button" x-ref="open" x-on:click="search = true; $nextTick(() => $refs.field.focus())" class="topbar-icon md:hidden" aria-label="{{ __('Search courses') }}">
                <flux:icon.magnifying-glass aria-hidden="true" />
            </button>
        </div>
    @endif

    @if ($colourModes)
        <flux:dropdown position="bottom" align="end" class="max-md:hidden">
            <button type="button" class="topbar-icon" aria-label="{{ __('Light or dark') }}">
                <flux:icon.sun class="dark:hidden" aria-hidden="true" />
                <flux:icon.moon class="hidden dark:block" aria-hidden="true" />
            </button>
            <x-theme-choices />
        </flux:dropdown>
    @endif

    @if ($user)
        @if (\App\Accounts\EnsureAccountReady::proof($user) === null)
            <livewire:notifications.bell :compact="true" />
            <livewire:messages.icon />
        @endif

        @if ($canEdit)
            {{-- A plain form, so it works on every page and brings the reader back to it. --}}
            <form method="POST" action="{{ route('edit-mode.update') }}" class="shrink-0 px-1">
                @csrf
                <input type="hidden" name="on" value="{{ $editing ? 0 : 1 }}">
                <button type="submit" role="switch" aria-checked="{{ $editing ? 'true' : 'false' }}" class="group flex h-10 items-center gap-2 rounded-sm">
                    <span class="max-lg:sr-only">{{ __('Edit mode') }}</span>
                    <span class="flex h-4 w-8 items-center rounded-full bg-muted p-0.5 group-aria-checked:justify-end group-aria-checked:bg-accent dark:bg-zinc-600 dark:ring-1 dark:ring-line-strong">
                        <span class="size-3 rounded-full bg-white"></span>
                    </span>
                </button>
            </form>
        @endif

        <x-desktop-user-menu :$course />
    @else
        <a href="{{ route('login') }}" wire:navigate class="shrink-0 rounded-sm px-2 text-accent-content hover:underline">{{ __('Log in') }}</a>
    @endif
</header>

<flux:modal name="site-menu" flyout position="left" class="w-72 p-0!">
    <div class="flex h-15 items-center border-b border-line px-4 pe-12">
        <x-app-logo :href="route('home')" />
    </div>
    <nav aria-label="{{ __('Site') }}" class="flex flex-col p-2">
        @foreach ($links as $link)
            <a href="{{ $link['url'] }}" @unless ($link['external'] ?? false) wire:navigate @endunless @if ($link['new_tab'] ?? false) target="_blank" rel="noopener" @endif class="pill h-12" @if ($link['current'] ?? false) aria-current="page" @endif>{{ $link['label'] }}</a>
        @endforeach
    </nav>
    @if ($colourModes)
        <div class="border-t border-line p-4" x-data>
            <flux:radio.group x-model="$flux.appearance" :label="__('Light or dark')">
                <flux:radio value="light" :label="__('Light')" />
                <flux:radio value="dark" :label="__('Dark')" />
                <flux:radio value="system" :label="__('Same as device')" />
            </flux:radio.group>
        </div>
    @endif
</flux:modal>
