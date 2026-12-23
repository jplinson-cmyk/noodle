{{-- The rows of a section, or of the inside of a subsection ($nested). wire:sort must come before its other attributes. --}}
@if ($editing && $bulk && $container->activities->isNotEmpty())
    <button type="button" class="mt-2 rounded-sm text-sm text-accent-content hover:underline disabled:opacity-50" x-on:click="pickAll(@js($container->activities->map(fn ($row) => 'activity-'.$row->id)->values()))"
        x-bind:disabled="$wire.picked.some((row) => row.startsWith('section'))">
        {{ $nested ? __('Select all in subsection') : __('Select all in section') }}<span class="sr-only">: {{ $nested ? $container->parentActivity->title : $container->title }}</span>
    </button>
@endif
@if ($container->activities->isNotEmpty() || $editing)
    <ul class="mt-3 min-h-2 space-y-2" @if ($editing) wire:sort="sortActivity" wire:sort:group-id="{{ $container->id }}" wire:sort:config="{ handle: '[data-activity-handle]' }" wire:sort:group="activities" @endif>
        @foreach ($container->activities as $activity)
            @continue(! $types->has($activity->type))
            @include($activity->type === App\Content\SubsectionType::KEY ? 'livewire.content.course-subsection' : 'livewire.content.course-activity', ['type' => $types[$activity->type]])
        @endforeach
    </ul>
@endif

@if ($editing)
    <flux:button class="mt-3 w-full" size="sm" icon="plus"
        x-on:click="$dispatch('open-chooser', { url: '{{ route('activities.create', [$course, $container, 'TYPE']) }}', section: {{ $container->id }}, nested: {{ $nested ? 'true' : 'false' }} })">
        {{ __('Activity or resource') }}<span class="sr-only"> {{ __('in :title', ['title' => $nested ? $container->parentActivity->title : $container->title]) }}</span>
    </flux:button>
@endif
