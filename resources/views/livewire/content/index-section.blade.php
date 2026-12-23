@php
    $access = App\Availability\Availability::check($section, $user);
    $isGeneral = $section->isGeneral();
    $isClosed = ! $isGeneral && in_array($section->id, $collapsed, true);
    $here = $activity === null && $sectionId === $section->id;
    $url = route('courses.show', [$course, 'section' => $section->id]);
    $href = $course->showsOneSection() && ! $isGeneral
        ? $url
        : route('courses.show', $course).'#section-'.$section->id;
@endphp

<li wire:key="index-section-{{ $section->id }}" class="mb-2" @if ($editing && ! $isGeneral) wire:sort:item="{{ $section->id }}" @endif>
    <div class="index-row flex items-center gap-1 rounded-sm border-s-4 border-transparent hover:bg-sunk-strong data-seen:border-accent data-seen:font-bold"
        x-bind:data-seen="seen === 'section-{{ $section->id }}'">
        @if ($isGeneral)
            <span class="size-7 shrink-0"></span>
        @else
            @include('livewire.content.index-chevron', ['id' => $section->id, 'name' => $section->title])
        @endif
        <a href="{{ $href }}" @if ($here) aria-current="page" @endif @class(['min-w-0 flex-1 rounded-sm py-1.5 wrap-anywhere', 'text-muted' => ! $section->is_visible || ! $access->open])>
            {{ $section->title }}
            @if ($section->isCurrent())
                <span class="sr-only">({{ __('current section') }})</span>
            @endif
        </a>
        @if (! $section->is_visible)
            <flux:icon.eye-slash variant="micro" class="shrink-0 text-muted" /><span class="sr-only">{{ __('Hidden from students') }}</span>
        @elseif ($access->reasons)
            <flux:icon.lock-closed variant="micro" class="shrink-0 text-muted" /><span class="sr-only">{{ __('Restricted') }}</span>
        @endif
        @if ($editing)
            <span class="index-tools">
            @unless ($isGeneral)
                <span data-index-section-handle class="flex size-7 shrink-0 cursor-grab items-center justify-center text-muted max-sm:hidden" title="{{ __('Drag to move') }}"><flux:icon.arrows-up-down variant="micro" aria-hidden="true" /></span>
            @endunless
            @if ($onPage)
                <button type="button" data-dialog class="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted hover:text-ink"
                    x-on:click="$dispatch('open-chooser', { url: '{{ route('activities.create', [$course, $section, 'TYPE']) }}', section: {{ $section->id }}, nested: false })"
                    aria-label="{{ __('Add an activity or resource in :title', ['title' => $section->title]) }}"><flux:icon.plus variant="micro" aria-hidden="true" /></button>
            @endif
            @include('livewire.content.index-menu', ['row' => 'section-'.$section->id, 'label' => __('Options for section :title', ['title' => $section->title]), 'view' => 'livewire.content.section-menu', 'with' => []])
            </span>
        @endif
    </div>
    <div id="index-{{ $section->id }}" @unless ($isGeneral) x-show="! collapsed.includes({{ $section->id }})" @if ($isClosed) style="display: none" @endif @endunless>
        @include('livewire.content.index-activities', ['container' => $section])
    </div>
</li>
