<section aria-label="{{ __('Entries') }}">
    <div class="mb-6 flex flex-wrap items-end justify-between gap-4">
        <form wire:submit="$refresh" role="search" class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <flux:input wire:model.live.debounce.400ms="search" type="search" icon="magnifying-glass" :aria-label="__('Search the glossary')" :placeholder="__('Search')" class="max-w-xs" />
            <flux:checkbox wire:model.live="fullText" :label="__('Search full text')" />
        </form>
        <div class="flex flex-wrap gap-2">
            @if ($canPrint)
                <flux:button icon="printer" :href="route('glossary.print', $activity)" target="_blank">{{ __('Print view') }}</flux:button>
            @endif
            @can('create', [App\Models\GlossaryEntry::class, $activity])
                <flux:button variant="primary" :href="route('glossary.create', $activity)" wire:navigate>{{ __('Add entry') }}</flux:button>
            @endcan
        </div>
    </div>

    <div role="group" aria-label="{{ __('Ways to browse') }}" class="mb-4 flex flex-wrap gap-1 border-b border-line pb-2">
        @foreach ($tabs as $key => $name)
            <button type="button" @class(['pill', 'is-current' => $current === $key]) wire:key="tab-{{ $key }}" wire:click="show('{{ $key }}')" aria-pressed="{{ $current === $key ? 'true' : 'false' }}" @if ($current === $key) aria-current="true" @endif>{{ $name }}</button>
        @endforeach
    </div>

    @if ($current === 'alphabet' && $search === '' && $glossary->shows_alphabet)
        <div role="group" aria-label="{{ __('First letter') }}" class="mb-6 flex flex-wrap gap-1">
            @foreach ([...$glossary->shows_special ? ['special' => __('Special')] : [], ...array_combine(range('A', 'Z'), range('A', 'Z')), ...$glossary->shows_all ? ['' => __('All')] : []] as $key => $name)
                <button type="button" wire:key="letter-{{ $key }}" wire:click="pickLetter('{{ $key }}')" aria-pressed="{{ $letter === (string) $key ? 'true' : 'false' }}" class="min-h-9 min-w-9 rounded-sm px-2 text-accent-content hover:underline aria-pressed:bg-accent-soft aria-pressed:font-bold">{{ $name }}</button>
            @endforeach
        </div>
    @elseif ($current === 'category' && $search === '')
        <flux:select wire:model.live="category" :label="__('Category')" class="mb-6 max-w-xs">
            <option value="">{{ __('All categories') }}</option>
            <option value="none">{{ __('Not in a category') }}</option>
            @foreach ($categories as $choice)
                <option value="{{ $choice->id }}">{{ $choice->name }}</option>
            @endforeach
        </flux:select>
    @elseif ($current === 'date' && $search === '')
        <flux:select wire:model.live="sort" :label="__('Order')" class="mb-6 max-w-xs">
            <option value="newest">{{ __('Newest first') }}</option>
            <option value="oldest">{{ __('Oldest first') }}</option>
            <option value="updated">{{ __('Last changed first') }}</option>
        </flux:select>
    @endif

    <p class="sr-only" role="status">{{ trans_choice(':count entry|:count entries', $entries->total()) }}</p>

    @if ($entries->isEmpty())
        <x-empty-state icon="language" :title="$search !== '' ? __('No entry matches your search') : __('No entries here')" />
    @else
        @php($heading = false)
        <div @class(['space-y-4' => $glossary->display_format !== 'list', 'space-y-2' => $glossary->display_format === 'list'])>
            @foreach ($entries as $entry)
                @php($group = match ($current) { 'alphabet' => App\Glossary\Entries::letter($entry->sort_key) ?? __('Special'), 'author' => $entry->user->name, default => false })
                @if ($group !== $heading)
                    <h2 class="pt-2 text-2xl/7 font-bold" wire:key="group-{{ $group }}">{{ $heading = $group }}</h2>
                @endif
                <article wire:key="entry-{{ $entry->id }}">
                    <x-card>
                        @unless ($entry->is_approved)
                            <x-badge tone="warning" class="mb-2">{{ __('Waiting for approval') }}</x-badge>
                        @endunless
                        @include('livewire.glossary.entry', ['format' => $glossary->display_format])
                        <div class="mt-3 flex flex-wrap items-center gap-2">
                            @if ($glossary->allows_comments || $glossary->display_format === 'continuous')
                                <a href="{{ route('glossary.entry', [$activity, $entry->id]) }}" wire:navigate class="text-sm text-accent-content hover:underline">
                                    {{ $glossary->allows_comments ? __('Comments (:n)', ['n' => $entry->comments_count]) : __('Open') }}<span class="sr-only">: {{ $entry->concept }}</span>
                                </a>
                            @endif
                            @if ($staff && ! $entry->is_approved)
                                <flux:button size="sm" wire:click="approve({{ $entry->id }}, true)" :aria-label="__('Approve :name', ['name' => $entry->concept])">{{ __('Approve') }}</flux:button>
                            @endif
                            {{-- The policy answers the same, but asking it for all of 200 entries takes a second. --}}
                            @if ($staff || ($entry->user_id === auth()->id() && auth()->user()->can('update', $entry)))
                                <flux:button size="sm" variant="ghost" icon="pencil" :href="route('glossary.edit', [$activity, $entry->id])" wire:navigate :aria-label="__('Edit :name', ['name' => $entry->concept])" />
                                <flux:button size="sm" variant="ghost" icon="trash" wire:click="delete({{ $entry->id }})" wire:confirm="{{ __('Delete this entry?') }}" :aria-label="__('Delete :name', ['name' => $entry->concept])" />
                            @endif
                        </div>
                    </x-card>
                </article>
            @endforeach
        </div>
        <flux:pagination :paginator="$entries" class="mt-4" />
    @endif
</section>
