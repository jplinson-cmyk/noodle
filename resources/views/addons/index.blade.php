{{-- Adds plugins and themes and turns them on and off. With $do it asks about one of them, $one, and shows nothing else. --}}
@php
    $isTheme = $one ? $one['kind'] === 'theme' : request()->query('kind') === 'theme';
    $kinds = ['plugin' => __('Plugins'), 'theme' => __('Themes')];
    $title = $do === null ? __('Add-ons') : __(match ($do) {
        'on' => $isTheme ? 'Use the theme :name' : 'Turn on :name',
        'off' => $isTheme ? 'Stop using the theme :name' : 'Turn off :name',
        'update' => 'Update :name',
        default => 'Remove :name',
    }, ['name' => $one['name']]);
@endphp
<x-layouts::app :$title>
    <x-page-header :$title :breadcrumbs="[
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        $isTheme ? ['label' => __('Appearance'), 'url' => route('admin.index', ['tab' => 'appearance'])] : ['label' => __('Plugins'), 'url' => route('admin.index', ['tab' => 'plugins'])],
        ['label' => __('Add-ons'), 'url' => $do ? route('admin.addons') : null],
        ...$do ? [['label' => $title, 'url' => null]] : [],
    ]">
        @unless ($do)
            {{ __('Plugins give Noodle something new to do. Themes give it another look. Both are extra: Noodle works without them.') }}
        @endunless
    </x-page-header>

    <div class="max-w-3xl space-y-6">
        @error('addon')
            <x-alert tone="danger" role="alert">{{ $message }}</x-alert>
        @enderror

        @if ($do)
            <x-card>
                <form method="POST" action="{{ $do === 'update' ? route('admin.addons.install') : route('admin.addons.change', [$one['id'], $do]) }}" @if ($do === 'update') enctype="multipart/form-data" @endif class="space-y-6">
                    @csrf

                    @if ($do === 'on')
                        <p>{{ $isTheme ? __('Everybody sees the site with these colours from then on. A brand colour or log in picture you chose yourself stays.') : __('Noodle first checks its files. If something is wrong with them, it stays off and nothing changes.') }}</p>
                    @elseif ($do === 'off')
                        <p>{{ $isTheme ? __('The site gets the look of Noodle back. The theme stays here, so you can use it again.') : __('Its settings and data stay, and come back when you turn it on again.') }}</p>
                    @elseif ($do === 'update')
                        <p>{{ __('Version :version is here now. Download the newer one, then choose it below. Settings and data stay.', ['version' => $one['version']]) }}
                            <a href="{{ config('addons.downloads') }}" target="_blank" rel="noopener" class="text-accent-content underline">{{ __('Open the downloads of Noodle (new tab)') }}</a></p>
                    @else
                        <p>{{ $isTheme ? __('Its file is deleted here. You can install it again at any time.') : __('Its files are deleted here. Its data stays in the database, so nothing is lost when you install it again.') }}</p>
                    @endif

                    @if ($activities)
                        <x-alert tone="warning">{{ trans_choice('{1} :count activity in a course cannot be opened without this plugin. It keeps its place there.|[2,*] :count activities in courses cannot be opened without this plugin. They keep their place there.', $activities) }}</x-alert>
                    @endif

                    @if ($do === 'update')
                        {{-- wire:model does nothing in a plain form. It gives the field its id and its error. --}}
                        <x-file-input :label="__('Zip file with the new version')" :description="__('At most 5 MB. Do not unpack it.')" name="file" wire:model="file" accept=".zip" required />
                    @endif

                    @if ($do === 'remove' && ! $isTheme)
                        <fieldset class="space-y-4 rounded-md border border-line p-4">
                            <legend class="px-1 font-semibold">{{ __('Delete its data too?') }}</legend>
                            <p>{{ __('Then its activities go to "Deleted items" of their courses, and everything people did in them is deleted. This cannot be undone.') }}</p>
                            <p>
                                @if ($backup)
                                    {{ __('The last backup of the whole site was made on') }} <x-datetime :value="$backup" />.
                                @else
                                    <strong>{{ __('There is no backup of the whole site.') }}</strong>
                                @endif
                            </p>
                            <flux:checkbox name="data" value="1" :label="__('Yes, delete its data for good')" />
                            <flux:input name="confirm" :label="__('If you ticked that, type :id here', ['id' => $one['id']])" autocomplete="off" class="max-w-xs" />
                        </fieldset>
                    @endif

                    <flux:input name="password" type="password" :label="__('Your password')" required autocomplete="current-password" viewable class="max-w-xs" />

                    <div class="flex flex-wrap gap-3">
                        <flux:button type="submit" :variant="$do === 'remove' ? 'danger' : 'primary'">{{ match ($do) {
                            'on' => $isTheme ? __('Use this theme') : __('Turn on'),
                            'off' => $isTheme ? __('Stop using') : __('Turn off'),
                            'update' => __('Update'),
                            default => __('Remove'),
                        } }}</flux:button>
                        <flux:button :href="route('admin.addons')">{{ __('Cancel') }}</flux:button>
                    </div>
                </form>
            </x-card>
        @else
            @unless (config('addons.on'))
                <x-alert tone="warning">{{ __('All plugins and themes are off now, because the server file .env says ADDONS=false. Take that line out to use them again.') }}</x-alert>
            @endunless
            @if ($unreadable)
                <x-alert tone="warning">{{ __('The list of plugins could not be read, so all of them are off. Their data is still there. Turn them on again one by one.') }}</x-alert>
            @endif

            @foreach ($isTheme ? array_reverse($kinds) : $kinds as $kind => $heading)
                <section aria-labelledby="{{ $kind }}s">
                    <h2 id="{{ $kind }}s" class="mb-3 text-xl/6 font-bold">{{ $heading }}</h2>
                    <ul class="space-y-3">
                        @forelse ($addons->where('kind', $kind) as $addon)
                            @php
                                $on = $addon['on'];
                                $ask = fn (string $do) => route('admin.addons', ['do' => $do, 'addon' => $addon['id']]);
                            @endphp
                            <li>
                                <x-card>
                                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                                        <h3 class="min-w-0 text-lg font-semibold wrap-anywhere">{{ $addon['name'] }}</h3>
                                        <x-badge :tone="$on ? 'success' : 'neutral'">{{ $kind === 'theme' ? ($on ? __('In use') : __('Not in use')) : ($on ? __('On') : __('Off')) }}</x-badge>
                                    </div>
                                    <p class="text-sm text-muted">{{ $addon['version'] === '' ? '' : __('Version :version', ['version' => $addon['version']]) }}{{ $addon['author'] === '' ? '' : ' · '.$addon['author'] }}</p>
                                    <p class="mt-2 wrap-anywhere">{{ $addon['description'] }}</p>
                                    @if ($addon['problem'])
                                        <x-alert tone="warning" class="mt-3">{{ $addon['problem'] }}</x-alert>
                                    @endif
                                    <div class="mt-4 flex flex-wrap gap-2">
                                        @if ($on)
                                            <flux:button size="sm" :href="$ask('off')" :aria-label="$kind === 'theme' ? __('Stop using :name', ['name' => $addon['name']]) : __('Turn off :name', ['name' => $addon['name']])">{{ $kind === 'theme' ? __('Stop using') : __('Turn off') }}</flux:button>
                                        @else
                                            <flux:button size="sm" variant="primary" :href="$ask('on')" :aria-label="$kind === 'theme' ? __('Use this theme: :name', ['name' => $addon['name']]) : __('Turn on :name', ['name' => $addon['name']])">{{ $kind === 'theme' ? __('Use this theme') : __('Turn on') }}</flux:button>
                                        @endif
                                        <flux:button size="sm" :href="$ask('update')" :aria-label="__('Update :name', ['name' => $addon['name']])">{{ __('Update') }}</flux:button>
                                        <flux:button size="sm" :href="$ask('remove')" :aria-label="__('Remove :name', ['name' => $addon['name']])">{{ __('Remove') }}</flux:button>
                                    </div>
                                </x-card>
                            </li>
                        @empty
                            <li class="text-muted">{{ $kind === 'theme' ? __('No theme is installed. The site has the look of Noodle itself.') : __('No plugin is installed.') }}</li>
                        @endforelse
                    </ul>
                </section>
            @endforeach

            <x-card>
                <h2 class="mb-3 text-xl/6 font-bold">{{ __('Add a plugin or theme') }}</h2>
                <ol class="mb-6 list-decimal space-y-1 ps-5">
                    <li>{{ __('Open the page with the downloads of Noodle. It has one zip file for every plugin and theme.') }}
                        <a href="{{ config('addons.downloads') }}" target="_blank" rel="noopener" class="text-accent-content underline">{{ __('Open the downloads of Noodle (new tab)') }}</a></li>
                    <li>{{ __('Download the one you want. Its name starts with plugin- or theme-. Do not unpack it.') }}</li>
                    <li>{{ __('Choose that file here, type your password and press Install.') }}</li>
                </ol>
                <form method="POST" action="{{ route('admin.addons.install') }}" enctype="multipart/form-data" class="space-y-6">
                    @csrf
                    {{-- wire:model does nothing in a plain form. It gives the field its id and its error. --}}
                    <x-file-input :label="__('Zip file')" :description="__('At most 5 MB. A plugin has to be one that was published with Noodle; any other is refused.')" name="file" wire:model="file" accept=".zip" required />
                    <flux:input name="password" type="password" :label="__('Your password')" required autocomplete="current-password" viewable class="max-w-xs" />
                    <flux:button type="submit" variant="primary">{{ __('Install') }}</flux:button>
                </form>
            </x-card>
        @endif
    </div>
</x-layouts::app>
