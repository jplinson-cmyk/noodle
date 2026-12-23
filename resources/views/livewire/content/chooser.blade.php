{{-- "Add an activity or resource". Opened by the open-chooser event, which carries the address for the section it was opened in. --}}
@php
    $groups = [
        'all' => __('All'),
        'activities' => __('Activities'),
        'resource' => __('Resources'),
        'starred' => __('Starred'),
        'assessment' => __('Assessment'),
        'collaboration' => __('Collaboration'),
        'communication' => __('Communication'),
        'interactive' => __('Interactive content'),
        'other' => __('Other'),
    ];
    $items = collect(App\Activities\ActivityTypes::offered())->map(fn ($type) => [
        'key' => $type->key(), 'label' => $type->label(), 'about' => $type->description(), 'group' => $type->category(),
        'direct' => $type->key() === App\Content\SubsectionType::KEY,
    ])->sortBy('label')->values();
@endphp

<flux:modal name="chooser" class="w-full max-w-200">
    <div
        x-data="{
            items: @js($items),
            starred: @js($starred),
            url: '', section: null, nested: false, group: 'all', search: '', about: null,
            matches(key) {
                const item = this.items.find((other) => other.key === key);
                const words = this.search.trim().toLowerCase();
                if (item.direct && this.nested) return false;
                if (words) return (item.label + ' ' + item.about).toLowerCase().includes(words);
                return { all: true, activities: item.group !== 'resource', starred: this.starred.includes(key) }[this.group] ?? item.group === this.group;
            },
            get empty() { return ! this.items.some((item) => this.matches(item.key)); },
            star(key) {
                this.starred = this.starred.includes(key) ? this.starred.filter((other) => other !== key) : [...this.starred, key];
                $wire.starType(key);
            },
            pick(event, item) {
                if (! item.direct) return;
                event.preventDefault();
                $wire.addSubsection(this.section);
                $flux.modal('chooser').close();
            },
            step(event, by) {
                const tiles = [...$refs.grid.querySelectorAll('[data-tile]')].filter((tile) => tile.offsetParent);
                const next = tiles[tiles.indexOf(event.target) + by];
                if (next) { event.preventDefault(); next.focus(); }
            },
        }"
        x-on:open-chooser.window="url = $event.detail.url; section = $event.detail.section; nested = $event.detail.nested; search = ''; about = null; $flux.modal('chooser').show()"
        class="space-y-4"
    >
        <flux:heading level="2" size="lg">{{ __('Add an activity or resource') }}</flux:heading>

        <div x-show="about === null" class="space-y-4">
            <flux:input type="search" autofocus icon="magnifying-glass" x-model="search" :placeholder="__('Search')" :aria-label="__('Search activities and resources')" />

            <div class="grid gap-4 md:grid-cols-[11rem_1fr]">
                <div role="group" aria-label="{{ __('Categories') }}" class="flex flex-wrap gap-1 md:flex-col" x-show="search.trim() === ''">
                    @foreach (array_intersect_key($groups, ['all' => 1, 'activities' => 1, 'starred' => 1] + $items->pluck('group', 'group')->all()) as $key => $label)
                        <button type="button" x-on:click="group = '{{ $key }}'" x-bind:aria-pressed="group === '{{ $key }}'" aria-pressed="{{ $key === 'all' ? 'true' : 'false' }}"
                            class="min-h-9 rounded-sm px-3 py-1 text-start hover:bg-sunk-strong aria-pressed:bg-accent aria-pressed:text-accent-foreground">{{ $label }}</button>
                    @endforeach
                </div>

                <div class="min-h-64" x-bind:class="search.trim() !== '' && 'md:col-span-2'">
                    <ul x-ref="grid" class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        @foreach ($items as $item)
                            <li x-show="matches('{{ $item['key'] }}')" class="flex items-center gap-2 rounded-md border border-line p-2 hover:border-line-strong hover:bg-sunk">
                                <a data-tile x-bind:href="url.replace('TYPE', '{{ $item['key'] }}')" href="#" x-on:click="pick($event, @js($item))"
                                    x-on:keydown.right="step($event, 1)" x-on:keydown.down="step($event, 1)" x-on:keydown.left="step($event, -1)" x-on:keydown.up="step($event, -1)"
                                    class="flex min-w-0 flex-1 items-center gap-3 rounded-sm sm:flex-col sm:items-start sm:gap-1">
                                    <x-activity-icon :type="$types[$item['key']]" :size="40" />
                                    <span class="min-w-0 wrap-anywhere">{{ $item['label'] }}</span>
                                </a>
                                <span class="flex shrink-0 flex-col">
                                    <button type="button" x-on:click="star('{{ $item['key'] }}')" x-bind:aria-pressed="starred.includes('{{ $item['key'] }}')" class="group flex size-7 items-center justify-center rounded-sm text-muted hover:text-ink" aria-label="{{ __('Star :name', ['name' => $item['label']]) }}">
                                        <flux:icon.star variant="micro" class="hidden text-accent-content group-aria-pressed:block" aria-hidden="true" />
                                        <flux:icon.star variant="outline" class="size-4 group-aria-pressed:hidden" aria-hidden="true" />
                                    </button>
                                    <button type="button" x-on:click="about = '{{ $item['key'] }}'" class="flex size-7 items-center justify-center rounded-sm text-muted hover:text-ink" aria-label="{{ __('About :name', ['name' => $item['label']]) }}">
                                        <flux:icon.information-circle variant="mini" aria-hidden="true" />
                                    </button>
                                </span>
                            </li>
                        @endforeach
                    </ul>
                    <p x-show="empty" x-cloak role="status" x-text="search.trim() ? @js(__('No results found for ":words".')).replace(':words', search) : @js(__('No starred items yet.'))"></p>
                </div>
            </div>
        </div>

        @foreach ($items as $item)
            <div x-show="about === '{{ $item['key'] }}'" x-cloak class="space-y-4">
                <div class="flex items-center gap-3">
                    <x-activity-icon :type="$types[$item['key']]" />
                    <h3 class="text-xl font-bold">{{ $item['label'] }}</h3>
                </div>
                <p>{{ $item['about'] }}</p>
                <div class="flex justify-end gap-2">
                    <flux:button x-on:click="about = null">{{ __('Back') }}</flux:button>
                    <flux:button variant="primary" href="#" x-bind:href="url.replace('TYPE', '{{ $item['key'] }}')" x-on:click="pick($event, {{ Illuminate\Support\Js::from($item) }})">{{ __('Add') }}</flux:button>
                </div>
            </div>
        @endforeach
    </div>
</flux:modal>
