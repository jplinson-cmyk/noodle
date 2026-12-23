{{-- A section inside a section: its own card with its own activities. --}}
@php
    $inner = $activity->subsection;
    $access = $activity->access($user);
    $isClosed = $inner && in_array($inner->id, $collapsed, true);
@endphp

<li
    id="activity-{{ $activity->id }}"
    wire:key="activity-{{ $activity->id }}"
    @if ($editing) wire:sort:item="{{ $activity->id }}" @endif
    data-outline="activity-{{ $activity->id }}"
    @class(['scroll-mt-20 rounded-md border border-line p-3 target:border-accent', 'bg-surface' => $activity->is_visible && $access->open])
>
    <div class="flex items-start gap-2">
        @if ($editing && $bulk)
            <flux:checkbox wire:model="picked" :value="'activity-'.$activity->id" class="mt-2" :aria-label="__('Select :title', ['title' => $activity->title])"
                x-bind:disabled="$wire.picked.some((row) => row.startsWith('section'))" />
        @endif

        @if ($editing)
            <button type="button" id="activity-{{ $activity->id }}-handle" data-activity-handle
                class="mt-1 flex size-7 shrink-0 cursor-grab max-sm:hidden items-center justify-center rounded-sm text-muted hover:text-ink"
                wire:keydown.up.prevent="moveActivity({{ $activity->id }}, -1)" wire:keydown.down.prevent="moveActivity({{ $activity->id }}, 1)"
                aria-label="{{ __('Move :title. Drag it, or press the up and down arrow keys.', ['title' => $activity->title]) }}">
                <flux:icon.arrows-up-down variant="mini" aria-hidden="true" />
            </button>
        @endif

        @if ($inner)
        <button type="button" class="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-content"
            x-on:click="flip({{ $inner->id }})" aria-expanded="{{ $isClosed ? 'false' : 'true' }}" x-bind:aria-expanded="! collapsed.includes({{ $inner->id }})" aria-controls="subsection-{{ $activity->id }}" aria-label="{{ $activity->title }}">
            <span class="transition-transform" x-bind:class="collapsed.includes({{ $inner->id }}) && '-rotate-90 rtl:rotate-90'"><flux:icon.chevron-down variant="mini" aria-hidden="true" /></span>
        </button>
        @endif

        <div class="min-w-0 flex-1 pt-0.5">
            <h3 class="text-base/7 font-bold wrap-anywhere">
                @if ($editing)
                    @include('livewire.content.inline-name', ['method' => 'renameActivity', 'id' => $activity->id, 'name' => $activity->title, 'href' => null])
                @else
                    {{ $activity->title }}
                @endif
            </h3>
            @if ($staff && ! $activity->is_visible)
                <x-badge><flux:icon.eye-slash variant="micro" aria-hidden="true" />{{ __('Hidden from students') }}</x-badge>
            @endif
        </div>

        @if ($editing)
            @include('livewire.content.activity-menu')
        @endif
    </div>

    <div id="subsection-{{ $activity->id }}" @if ($inner) x-show="! collapsed.includes({{ $inner->id }})" @if ($isClosed) style="display: none" @endif @endif>
        @include('livewire.content.locked', ['reasons' => $access->reasons, 'locked' => ! $access->open])

        @if ($inner && $access->open)
            @include('livewire.content.course-activities', ['container' => $inner, 'nested' => true])
        @endif
    </div>
</li>
