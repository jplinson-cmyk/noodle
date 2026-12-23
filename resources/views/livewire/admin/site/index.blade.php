<div>
    <x-page-header :title="__('Site administration')" :breadcrumbs="[
        ['label' => __('Home'), 'url' => route('home')],
        ['label' => __('Site administration'), 'url' => route('admin.index')],
        ['label' => $pages !== null ? __('Search results') : __($current), 'url' => null],
    ]" />

    <form role="search" action="{{ route('admin.index') }}" class="mb-4 flex max-w-lg items-end gap-2">
        <div class="min-w-0 flex-1">
            <flux:input type="search" name="q" :value="$search" icon="magnifying-glass" :placeholder="__('Search settings and pages')" :aria-label="__('Search settings and pages')" />
        </div>
        <flux:button type="submit">{{ __('Search') }}</flux:button>
    </form>

    <x-tabs :items="$tabs" :max="8" :label="__('Site administration')" />

    @if ($pages !== null)
        @php($trail = fn (array $place) => implode(' / ', array_unique([__($place['tab']), __($place['group'])])))
        <h2 class="mb-4 text-xl font-bold text-ink">{{ __('Search results for: :text', ['text' => $search]) }}</h2>

        @if ($pages->isEmpty() && $settings === [])
            <x-empty-state icon="magnifying-glass" :title="__('No results for :text', ['text' => $search])">{{ __('Try fewer or other words.') }}</x-empty-state>
        @endif

        @if ($pages->isNotEmpty())
            <x-card class="mb-6">
                <h3 class="mb-2 font-bold text-ink">{{ __('Pages') }}</h3>
                <ul class="space-y-1">
                    @foreach ($pages as $item)
                        <li>
                            <span class="text-muted">{{ $trail($item) }} /</span>
                            <a href="{{ $item['url'] }}" wire:navigate class="text-accent-content hover:underline">{{ __($item['label']) }}</a>
                        </li>
                    @endforeach
                </ul>
            </x-card>
        @endif

        @foreach ($settings as $page => $keys)
            <section class="mb-6" wire:key="found-{{ $page }}">
                <h3 class="mb-2 text-muted">
                    {{ $trail($registry[$page]) }} /
                    <a href="{{ route('admin.settings.page', $page) }}" wire:navigate class="text-accent-content hover:underline">{{ __($registry[$page]['label']) }}</a>
                </h3>
                <livewire:admin.site-settings :$page :only="$keys" :key="'found-'.$page.'-'.md5($search)" />
            </section>
        @endforeach
    @else
        @if ($notices !== null)
            <section class="mb-6" aria-labelledby="notices">
                <h2 id="notices" class="mb-2 text-xl font-bold text-ink">{{ __('Notices') }}</h2>
                @forelse ($notices as $notice)
                    <x-alert :tone="$notice['tone']" class="mb-2">
                        @if ($notice['url'])
                            <a href="{{ $notice['url'] }}" wire:navigate class="font-semibold underline">{{ $notice['title'] }}</a>:
                        @else
                            <strong>{{ $notice['title'] }}</strong>:
                        @endif
                        {{ $notice['text'] }}
                    </x-alert>
                @empty
                    <p class="text-muted">{{ __('Nothing needs your attention.') }}</p>
                @endforelse
            </section>
        @endif

        <x-card class="divide-y divide-line py-0! sm:py-0!">
            @foreach ($groups as $group => $items)
                <section class="grid gap-2 py-5 md:grid-cols-[1fr_3fr] md:gap-6">
                    <h2 class="text-xl font-bold text-ink">{{ __($group) }}</h2>
                    <ul class="space-y-2">
                        @foreach ($items as $item)
                            <li><a href="{{ $item['url'] }}" wire:navigate class="text-accent-content hover:underline">{{ __($item['label']) }}</a></li>
                        @endforeach
                    </ul>
                </section>
            @endforeach
        </x-card>

        <p class="text-sm text-muted">{{ __('Noodle version :version', ['version' => config('app.version')]) }}</p>
    @endif
</div>
