{{-- One activity in a section. Students get no link until it opens. --}}
@php
    $access = $activity->access($user);
    $waits = $activity->waits();
    $openable = $staff || ($access->open && ! $waits);
    $isDone = in_array($activity->id, $completed, true);
    $tracked = $course->tracksCompletion() && $activity->completion_rule !== App\Enums\CompletionRule::None;
    $inline = $type->showsInline();
    // A file or an address opens at once, unless it is shown inside its own page.
    $file = $activity->type === 'file' ? $activity->files->firstWhere('collection', 'content') : null;
    $display = $activity->type === 'link' ? $activity->link?->display : ($file ? $activity->fileDisplay($file) : 'embed');
    $newTab = in_array($display, ['auto', 'popup'], true);
@endphp

<li
    id="activity-{{ $activity->id }}"
    wire:key="activity-{{ $activity->id }}"
    @if ($editing) wire:sort:item="{{ $activity->id }}" @endif
    data-outline="activity-{{ $activity->id }}"
    @if ($activity->indent) style="margin-inline-start: {{ $activity->indent * 1.5 }}rem" @endif
    @class([
        'scroll-mt-20 rounded-md border p-3 target:border-accent',
        'border-success-line' => $tracked && $isDone,
        'border-line' => ! ($tracked && $isDone),
        'hover:border-line-strong' => $openable && ! $inline,
        'bg-surface' => $openable && $activity->is_visible,
    ])
>
    <div class="flex flex-wrap items-start gap-2 sm:flex-nowrap sm:gap-3">
        @if ($editing && $bulk)
            <flux:checkbox wire:model="picked" :value="'activity-'.$activity->id" class="mt-3" :aria-label="__('Select :title', ['title' => $activity->title])"
                x-bind:disabled="$wire.picked.some((row) => row.startsWith('section'))" />
        @endif

        @if ($editing)
            <button type="button" id="activity-{{ $activity->id }}-handle" data-activity-handle
                class="{{ $inline ? '' : 'mt-2.5' }} flex size-7 shrink-0 cursor-grab max-sm:hidden items-center justify-center rounded-sm text-muted hover:text-ink"
                wire:keydown.up.prevent="moveActivity({{ $activity->id }}, -1)" wire:keydown.down.prevent="moveActivity({{ $activity->id }}, 1)"
                aria-label="{{ __('Move :title. Drag it, or press the up and down arrow keys.', ['title' => $activity->title]) }}">
                <flux:icon.arrows-up-down variant="mini" aria-hidden="true" />
            </button>
        @endif

        @unless ($inline)
            <x-activity-icon :type="$type" />
        @endunless

        <div class="min-w-0 flex-1 basis-40 self-center">
            @if ($inline)
                @if ($editing)
                    <p class="text-sm text-muted">{{ $type->label() }}: {{ $activity->title }}</p>
                @endif
                @if ($openable)
                    @include($type->inlineView())
                @else
                    <span class="wrap-anywhere">{{ $activity->title }}</span>
                @endif
            @else
                <div class="wrap-anywhere">
                    <span class="sr-only">{{ $type->label() }}:</span>
                    @if ($editing)
                        @include('livewire.content.inline-name', ['method' => 'renameActivity', 'id' => $activity->id, 'name' => $activity->title, 'href' => route('activities.show', $activity)])
                    @elseif ($openable && in_array($display, [null, 'embed'], true))
                        <a href="{{ route('activities.show', $activity) }}" wire:navigate class="rounded-sm text-accent-content hover:underline">{{ $activity->title }}</a>
                    @elseif ($openable)
                        <a href="{{ route('resources.open', $activity) }}" @if ($newTab) target="_blank" rel="noopener" @endif class="rounded-sm text-accent-content hover:underline">{{ $activity->title }}@if ($newTab)<span class="sr-only"> {{ __('(opens in a new tab)') }}</span>@endif</a>
                    @else
                        <span>{{ $activity->title }}</span>
                    @endif
                </div>
                @includeWhen($openable && $type->inlineView(), $type->inlineView())
            @endif

            <div class="flex flex-wrap gap-2">
                @if ($unread[$activity->id] ?? 0)
                    <x-badge tone="info">{{ trans_choice(':count unread post|:count unread posts', $unread[$activity->id]) }}</x-badge>
                @endif
                @if ($staff && ! $activity->is_visible)
                    <x-badge><flux:icon.eye-slash variant="micro" aria-hidden="true" />{{ __('Hidden from students') }}</x-badge>
                @endif
                @if ($activity->closes_at?->isPast() && ! in_array($activity->id, $open, true))
                    <x-badge>{{ __('Closed') }}</x-badge>
                @endif
                @if ($staff && $type->usesGroups() && in_array($activity->group_mode, ['separate', 'visible'], true))
                    <x-badge><flux:icon.user-group variant="micro" aria-hidden="true" />{{ $activity->group_mode === 'separate' ? __('Separate groups') : __('Visible groups') }}</x-badge>
                @endif
            </div>

            @if ($course->show_dates)
                @include('livewire.content.activity-dates', [
                    'extension' => null,
                    'late' => $learner && $tracked && ! $isDone,
                    'hideClosing' => in_array($activity->id, $open, true) && $activity->closes_at?->isPast(),
                ])
            @endif

            @if ($activity->show_description && $activity->intro && $openable)
                @include('livewire.glossary.text', ['text' => $activity->intro, 'course' => $course, 'class' => 'mt-2'])
            @endif

            @include('livewire.content.locked', ['reasons' => $access->reasons, 'locked' => ! $access->open])
        </div>

        <div @class(['ms-auto flex shrink-0 items-center gap-1', 'min-h-12' => ! $inline])>
            @include('livewire.content.completion', ['tickMethod' => 'tick('.$activity->id.')', 'canTick' => $openable, 'complete' => $isDone])

            @if ($editing)
                @include('livewire.content.activity-menu')
            @endif
        </div>
    </div>
</li>
