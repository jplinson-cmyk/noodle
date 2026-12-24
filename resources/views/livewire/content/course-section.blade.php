{{-- One section of the course page. General has no title bar unless it was given a name or is being edited. --}}
@php
    $isGeneral = $section->isGeneral();
    $access = App\Availability\Availability::check($section, $user);
    $current = $section->isCurrent();
    $bare = $isGeneral && ! $editing && ! $section->hasOwnTitle();
    $closes = ! $isGeneral && ! $summaries && $only === null;
    $isClosed = $closes && in_array($section->id, $collapsed, true);
    $url = route('courses.show', [$course, 'section' => $section->id]);
@endphp

<section
    id="section-{{ $section->id }}"
    wire:key="section-{{ $section->id }}"
    @if ($bare) aria-label="{{ $section->title }}" @else aria-labelledby="section-{{ $section->id }}-title" @endif
    @if ($canSort && ! $isGeneral) wire:sort:item="{{ $section->id }}" @endif
    data-outline="section-{{ $section->id }}"
    @class([
        'card group/section relative mb-4 scroll-mt-20 rounded-2xl border border-line bg-surface target:border-accent',
        'border-s-4 border-s-accent' => $current,
        'bg-sunk!' => ! $section->is_visible,
    ])
>
    @unless ($bare)
        <div class="flex items-start gap-2 p-4">
            @if ($editing && $bulk && ! $isGeneral)
                <flux:checkbox wire:model="picked" :value="'section-'.$section->id" class="mt-2.5" :aria-label="__('Select section :title', ['title' => $section->title])"
                    x-bind:disabled="$wire.picked.some((row) => row.startsWith('activity'))" />
            @endif

            @if ($canSort && ! $isGeneral)
                <button type="button" id="section-{{ $section->id }}-handle" data-section-handle
                    class="mt-1 flex size-7 shrink-0 cursor-grab max-sm:hidden items-center justify-center rounded-sm text-muted hover:text-ink"
                    wire:keydown.up.prevent="moveSection({{ $section->id }}, -1)" wire:keydown.down.prevent="moveSection({{ $section->id }}, 1)"
                    aria-label="{{ __('Move section :title. Drag it, or press the up and down arrow keys.', ['title' => $section->title]) }}">
                    <flux:icon.arrows-up-down variant="mini" aria-hidden="true" />
                </button>
            @endif

            @if ($closes)
                <button type="button" class="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-content"
                    x-on:click="flip({{ $section->id }})" aria-expanded="{{ $isClosed ? 'false' : 'true' }}" x-bind:aria-expanded="! collapsed.includes({{ $section->id }})"
                    aria-controls="section-{{ $section->id }}-content" aria-label="{{ $section->title }}">
                    <span class="transition-transform" x-bind:class="collapsed.includes({{ $section->id }}) && '-rotate-90 rtl:rotate-90'"><flux:icon.chevron-down variant="mini" aria-hidden="true" /></span>
                </button>
            @endif

            <div class="min-w-0 flex-1 pt-1">
                <h2 id="section-{{ $section->id }}-title" class="text-2xl/[1.8125rem] font-bold wrap-anywhere">
                    @if ($editing)
                        @include('livewire.content.inline-name', ['method' => 'renameSection', 'id' => $section->id, 'name' => $section->title, 'href' => $only === null && ! $isGeneral ? $url : null])
                    @elseif ($only === null && ! $isGeneral && $access->open)
                        <a href="{{ $url }}" wire:navigate class="rounded-sm hover:underline">{{ $section->title }}</a>
                    @else
                        {{ $section->title }}
                    @endif
                </h2>
                <div class="flex flex-wrap gap-2">
                    @if ($current)
                        <x-badge tone="info">{{ $course->format === 'weekly' ? __('This week') : __('Highlighted') }}</x-badge>
                    @endif
                    @if ($staff && ! $section->is_visible)
                        <x-badge><flux:icon.eye-slash variant="micro" aria-hidden="true" />{{ __('Hidden from students') }}</x-badge>
                    @endif
                </div>
            </div>

            @if ($editing)
                @include('livewire.content.section-menu')
            @endif
        </div>
    @endunless

    <div id="section-{{ $section->id }}-content" @if ($closes) x-show="! collapsed.includes({{ $section->id }})" @if ($isClosed) style="display: none" @endif @endif>
        @if ($access->reasons || ($access->open && $section->summary))
            <div @class(['px-4 pb-4', 'pt-4' => $bare])>
                @include('livewire.content.locked', ['reasons' => $access->reasons, 'locked' => ! $access->open])
                @includeWhen($access->open && $section->summary, 'livewire.glossary.text', ['text' => $section->summary, 'course' => $course])
            </div>
        @endif

        @if ($access->open)

            @if ($summaries && ! $isGeneral)
                @php
                    $inside = $section->activities->flatMap(fn ($activity) => [$activity, ...($activity->subsection->activities ?? [])]);
                    $tracked = $inside->filter(fn ($activity) => $activity->completion_rule !== App\Enums\CompletionRule::None);
                @endphp
                <p class="px-4 pb-4 text-sm text-muted">
                    {{ trans_choice(':count activity|:count activities', $inside->count()) }}
                    @if ($learner && $course->tracksCompletion() && $tracked->isNotEmpty())
                        &middot; {{ __(':done of :all done', ['done' => $tracked->whereIn('id', $completed)->count(), 'all' => $tracked->count()]) }}
                    @endif
                </p>
            @elseif ($section->activities->isNotEmpty() || $editing)
                <div @class(['rounded-b-2xl bg-sunk px-3 pt-1 pb-4 sm:px-4', 'border-t border-line' => ! $bare || $section->summary, 'rounded-t-2xl' => $bare && ! $section->summary])>
                    @include('livewire.content.course-activities', ['container' => $section, 'nested' => false])
                </div>
            @endif
        @endif
    </div>

    @if ($canSort)
        <button type="button" wire:click="addSection({{ $section->position + 1 }})"
            class="absolute start-1/2 top-full z-10 -mt-1 flex size-6 -translate-x-1/2 items-center justify-center rounded-full bg-accent text-accent-foreground opacity-0 group-hover/section:opacity-100 focus-visible:opacity-100 rtl:translate-x-1/2"
            aria-label="{{ __('Add a section after :title', ['title' => $section->title]) }}">
            <flux:icon.plus variant="micro" aria-hidden="true" />
        </button>
    @endif
</section>
