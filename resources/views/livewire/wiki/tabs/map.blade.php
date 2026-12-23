@use('App\Wiki\WikiPages')

<div class="space-y-4">
    <div class="max-w-xs">
        <flux:select wire:model.live="map" :label="__('Show')">
            <flux:select.option value="list">{{ __('Page list') }}</flux:select.option>
            <flux:select.option value="index">{{ __('Page index') }}</flux:select.option>
            <flux:select.option value="links">{{ __('Links of this page') }}</flux:select.option>
            <flux:select.option value="orphaned">{{ __('Orphaned pages') }}</flux:select.option>
            <flux:select.option value="updated">{{ __('Updated pages') }}</flux:select.option>
            <flux:select.option value="mine">{{ __('My contributions') }}</flux:select.option>
        </flux:select>
    </div>

    <x-card>
        @if (! $hasPages)
            <p class="text-muted">{{ __('This wiki has no pages yet.') }}</p>
        @elseif ($shownMap === 'list')
            <div class="space-y-4">
                @foreach ($groups as $letter => $members)
                    <section>
                        <h3 class="mb-1 font-bold text-ink">{{ $letter }}</h3>
                        <ul class="space-y-1">
                            @foreach ($members as $item)
                                <li>@include('livewire.wiki.link', ['url' => WikiPages::url($activity, $space, $item->title), 'label' => $item->title, 'written' => true])</li>
                            @endforeach
                        </ul>
                    </section>
                @endforeach
            </div>
        @elseif ($shownMap === 'index')
            <p class="mb-3 text-sm text-muted">{{ __('Every page that links lead to, starting from the first page.') }}</p>
            <ul class="space-y-1">
                @forelse ($tree as $item)
                    <li style="padding-inline-start: {{ (min($item['level'], 8) - 1) * 1.25 }}rem">
                        <span class="sr-only">{{ __('Level :level:', ['level' => $item['level']]) }}</span>
                        @include('livewire.wiki.link', ['url' => WikiPages::url($activity, $space, $item['title']), 'label' => $item['title'], 'written' => $item['written']])
                    </li>
                @empty
                    <li class="text-muted">{{ __('None') }}</li>
                @endforelse
            </ul>
        @elseif ($shownMap === 'links')
            <div class="grid gap-6 sm:grid-cols-2">
                <section>
                    <h3 class="mb-1 font-bold text-ink">{{ __('Pages this one links to') }}</h3>
                    <ul class="space-y-1">
                        @forelse ($linksTo as $key => $label)
                            <li>@include('livewire.wiki.link', ['url' => WikiPages::url($activity, $space, $label), 'label' => $label, 'written' => $written->has($key)])</li>
                        @empty
                            <li class="text-muted">{{ __('None') }}</li>
                        @endforelse
                    </ul>
                </section>
                <section>
                    <h3 class="mb-1 font-bold text-ink">{{ __('Pages that link here') }}</h3>
                    <ul class="space-y-1">
                        @forelse ($linkedFrom as $item)
                            <li>@include('livewire.wiki.link', ['url' => WikiPages::url($activity, $space, $item->title), 'label' => $item->title, 'written' => true])</li>
                        @empty
                            <li class="text-muted">{{ __('None') }}</li>
                        @endforelse
                    </ul>
                </section>
            </div>
        @else
            @if ($shownMap === 'orphaned')
                <p class="mb-3 text-sm text-muted">{{ __('Pages that no other page links to.') }}</p>
            @endif
            <ul class="space-y-2">
                @forelse ($listed as $item)
                    <li>
                        @include('livewire.wiki.link', ['url' => WikiPages::url($activity, $space, $item->title), 'label' => $item->title, 'written' => true])
                        <span class="block text-sm text-muted">{{ $item->current->user->name }}, <x-datetime :value="$item->current->created_at" /></span>
                    </li>
                @empty
                    <li class="text-muted">{{ __('None') }}</li>
                @endforelse
            </ul>
        @endif
    </x-card>
</div>
