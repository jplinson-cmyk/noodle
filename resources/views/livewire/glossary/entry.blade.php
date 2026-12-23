{{-- One entry in the glossary's own layout. Needs $activity, $entry (with its relations), $format, $withAuthor. Optional: $linked. --}}
@php($title = $format === 'faq' ? __('Question') : null)

@if ($format === 'continuous')
    <div class="flex flex-wrap gap-x-2">
        <h3 class="font-bold wrap-anywhere">{{ $entry->concept }}:</h3>
        @include('livewire.glossary.text', ['text' => $entry->definition, 'course' => $activity->course, 'except' => $entry->id, 'class' => 'min-w-0'])
    </div>
@else
    @if ($title)
        <p class="text-sm font-medium text-muted">{{ $title }}</p>
    @endif
    <h3 class="text-xl/6 font-bold wrap-anywhere">
        @if ($linked ?? true)
            <a href="{{ route('glossary.entry', [$entry->activity_id, $entry->id]) }}" wire:navigate class="text-accent-content hover:underline">{{ $entry->concept }}</a>
        @else
            {{ $entry->concept }}
        @endif
    </h3>
    @if ($withAuthor)
        <p class="mt-1 text-sm text-muted">
            {{ __('By :name', ['name' => $entry->user->name]) }}, <x-datetime :value="$entry->updated_at" />
        </p>
    @endif
    @if ($format !== 'list')
        @if ($format === 'faq')
            <p class="mt-3 text-sm font-medium text-muted">{{ __('Answer') }}</p>
        @endif
        @include('livewire.glossary.text', ['text' => $entry->definition, 'course' => $activity->course, 'except' => $entry->id, 'class' => 'mt-2'])
    @endif
@endif

@if ($format !== 'list')
    @if ($entry->files->isNotEmpty())
        <x-file-list :files="$entry->files" class="mt-3" />
    @endif
    @if ($entry->aliases->isNotEmpty())
        <p class="mt-3 text-sm text-muted">{{ __('Keywords: :words', ['words' => $entry->aliases->pluck('name')->implode(', ')]) }}</p>
    @endif
    @if ($entry->categories->isNotEmpty())
        <p class="mt-1 text-sm text-muted">{{ __('Categories: :names', ['names' => $entry->categories->pluck('name')->implode(', ')]) }}</p>
    @endif
@endif
