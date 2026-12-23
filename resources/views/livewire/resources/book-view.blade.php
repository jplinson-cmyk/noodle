<div>
    @if ($rows->isEmpty())
        <x-empty-state icon="book-open" :title="__('This book has no chapters yet')">
            @if ($canEdit)
                <x-slot:actions>
                    <flux:button variant="primary" :href="route('books.chapters.create', $activity)" wire:navigate>{{ __('Add chapter') }}</flux:button>
                </x-slot:actions>
            @endif
        </x-empty-state>
    @else
        <div class="grid items-start gap-6 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
            {{-- Open beside the text on a wide screen, closed above it on a phone. --}}
            <details class="rounded-md border border-line bg-surface p-4" x-data x-init="$el.open = matchMedia('(min-width: 48rem)').matches || @js($editing)">
                <summary class="cursor-pointer font-bold">{{ __('Table of contents') }}</summary>

                <nav aria-label="{{ __('Table of contents') }}" class="mt-3">
                    <ul class="space-y-1">
                        @foreach ($rows as $id => $row)
                            <li wire:key="chapter-{{ $id }}" @class(['ps-5' => $row['chapter']->is_subchapter && $book->numbering !== 'none'])>
                                <a href="{{ route('activities.show', [$activity, 'chapter' => $id]) }}" wire:navigate
                                    @if ($current->id === $id) aria-current="page" @endif
                                    @class([
                                        'block rounded-sm py-0.5 wrap-anywhere underline-offset-4 hover:underline',
                                        'font-bold text-ink' => $current->id === $id,
                                        'text-accent-content' => $current->id !== $id && ! $row['hidden'],
                                        'text-muted' => $current->id !== $id && $row['hidden'],
                                    ])>
                                    @if ($book->numbering === 'numbers' && $row['number'])
                                        {{ $row['number'] }}
                                    @elseif ($book->numbering === 'bullets')
                                        <span aria-hidden="true">&bull;</span>
                                    @endif
                                    {{ $row['chapter']->title }}
                                    @if ($row['hidden'])
                                        <span class="text-sm font-normal">({{ __('hidden from students') }})</span>
                                    @endif
                                </a>

                                @if ($editing)
                                    <div class="flex flex-wrap" role="group" aria-label="{{ __('Actions for :title', ['title' => $row['chapter']->title]) }}">
                                        <flux:button size="xs" variant="ghost" icon="arrow-up" wire:click="moveChapter({{ $id }}, -1)" :disabled="$loop->first" :aria-label="__('Move :title up', ['title' => $row['chapter']->title])" />
                                        <flux:button size="xs" variant="ghost" icon="arrow-down" wire:click="moveChapter({{ $id }}, 1)" :disabled="$loop->last" :aria-label="__('Move :title down', ['title' => $row['chapter']->title])" />
                                        <flux:button size="xs" variant="ghost" icon="pencil" :href="route('books.chapters.edit', [$activity, $id])" wire:navigate :aria-label="__('Edit :title', ['title' => $row['chapter']->title])" />
                                        <flux:button size="xs" variant="ghost" :icon="$row['chapter']->is_hidden ? 'eye-slash' : 'eye'" wire:click="hideChapter({{ $id }})"
                                            :aria-label="$row['chapter']->is_hidden ? __('Show :title', ['title' => $row['chapter']->title]) : __('Hide :title', ['title' => $row['chapter']->title])" />
                                        <flux:button size="xs" variant="ghost" icon="trash" wire:click="deleteChapter({{ $id }})"
                                            wire:confirm="{{ $row['chapter']->is_subchapter ? __('Delete this subchapter? This cannot be undone.') : __('Delete this chapter and its subchapters? This cannot be undone.') }}"
                                            :aria-label="__('Delete :title', ['title' => $row['chapter']->title])" />
                                        <flux:button size="xs" variant="ghost" icon="plus" :href="route('books.chapters.create', [$activity, 'after' => $id])" wire:navigate :aria-label="__('Add a chapter after :title', ['title' => $row['chapter']->title])" />
                                    </div>
                                @endif
                            </li>
                        @endforeach
                    </ul>
                </nav>

                <div class="mt-4 flex flex-col items-start gap-1 border-t border-line pt-3 text-sm">
                    <a href="{{ route('books.print', $activity) }}" target="_blank" class="text-accent-content underline-offset-4 hover:underline">{{ __('Print book') }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a>
                    @unless ($rows[$current->id]['hidden'])
                        <a href="{{ route('books.print', [$activity, 'chapter' => $current->id]) }}" target="_blank" class="text-accent-content underline-offset-4 hover:underline">{{ __('Print this chapter') }}<span class="sr-only"> {{ __('(opens in a new tab)') }}</span></a>
                    @endunless
                </div>
            </details>

            <article class="min-w-0 space-y-6">
                @if ($rows[$current->id]['hidden'])
                    <x-badge>{{ __('Hidden from students') }}</x-badge>
                @endif

                @unless ($book->custom_titles)
                    <h2 class="text-2xl font-bold wrap-anywhere">
                        @if ($book->numbering === 'numbers' && $rows[$current->id]['number'])
                            {{ $rows[$current->id]['number'] }}
                        @endif
                        {{ $current->title }}
                    </h2>
                @endunless

                @include('livewire.glossary.text', ['text' => $current->body, 'course' => $activity->course])

                <nav aria-label="{{ __('Chapters') }}" class="flex flex-wrap justify-between gap-3 border-t border-line pt-4">
                    @if ($previous)
                        <a href="{{ route('activities.show', [$activity, 'chapter' => $previous['chapter']->id]) }}" wire:navigate rel="prev" class="text-accent-content underline-offset-4 hover:underline">
                            <span class="block text-sm text-muted">{{ __('Previous') }}</span>{{ $previous['chapter']->title }}
                        </a>
                    @endif
                    @if ($next)
                        <a href="{{ route('activities.show', [$activity, 'chapter' => $next['chapter']->id]) }}" wire:navigate rel="next" class="ms-auto text-end text-accent-content underline-offset-4 hover:underline">
                            <span class="block text-sm text-muted">{{ __('Next') }}</span>{{ $next['chapter']->title }}
                        </a>
                    @endif
                </nav>
            </article>
        </div>
    @endif
</div>
