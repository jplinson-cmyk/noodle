@use('App\Enums\Availability')

@php
    $course = $activity->course;
    $section = $activity->section->parentActivity?->section ?? $activity->section;
    $type = $activityType;
    $missing = $type instanceof App\Activities\MissingType;
    $intro = $activity->page && ! $activity->page->show_description ? null : $activity->intro;
@endphp

<div>
    <x-page-header :title="$activity->title" :hide-title="$activity->page && ! $activity->page->show_title" :breadcrumbs="[
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        ['label' => $section->title, 'url' => route('courses.show', [$course, 'section' => $section->id])],
        ['label' => $activity->title, 'url' => null],
    ]">
        <x-slot:icon><x-activity-icon :type="$type" /></x-slot:icon>
        <x-slot:actions>
            @if ($staff && (! $activity->is_visible || ! $activity->section->isShown()))
                <x-badge><flux:icon.eye-slash variant="micro" aria-hidden="true" />{{ __('Hidden from students') }}</x-badge>
            @endif
        </x-slot:actions>
    </x-page-header>

    @if ($staff)
        <x-tabs :label="__('Activity')" :items="[
            ['label' => $type->label(), 'url' => route('activities.show', $activity), 'current' => true],
            ...$canEdit && ! $missing ? [['label' => __('Settings'), 'url' => route('activities.edit', $activity)]] : [],
            ...$staffLinks,
        ]" />
    @endif

    @if ($learner && $availability === Availability::Closed)
        <x-alert class="mb-4">{{ __('This is closed. You can still read it, but not add anything new.') }}</x-alert>
    @endif

    @if ($dated->opens_at || $dated->due_at || $dated->closes_at || $extension || $access->reasons || $intro)
        <div class="mb-6 space-y-3 rounded-md border border-line bg-sunk p-4">
            @if ($course->show_dates || $extension)
                @include('livewire.content.activity-dates', [
                    'activity' => $dated,
                    'late' => $learner && ! $complete && $activity->completion_rule !== App\Enums\CompletionRule::None,
                    'hideClosing' => false,
                ])
            @endif
            @include('livewire.content.locked', ['reasons' => $access->reasons, 'locked' => false])
            @if ($intro)
                @include('livewire.glossary.text', ['text' => $intro, 'course' => $course])
            @endif
        </div>
    @endif

    @if ($missing)
        <x-empty-state :icon="$type->icon()" :title="$type->description()">
            @if ($staff)
                {{ __('It needs the add-on ":addon", which is turned off or not installed. An administrator can turn it on.', ['addon' => $type->addon()]) }}
            @endif
        </x-empty-state>
    @else
        <livewire:dynamic-component :is="$type->component()" :activity="$activity" :key="'activity-'.$activity->id" />
    @endif

    @if ($previous || $next || ($course->tracksCompletion() && $activity->completion_rule !== App\Enums\CompletionRule::None))
    <x-sticky-footer>
        <nav aria-label="{{ __('Activities') }}" class="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3">
            <div class="min-w-0">
                @if ($previous)
                    <a href="{{ route('activities.show', $previous) }}" wire:navigate rel="prev" class="flex min-h-11 items-center gap-1 rounded-sm text-accent-content hover:underline">
                        <flux:icon.chevron-left variant="mini" class="shrink-0 rtl:rotate-180" aria-hidden="true" />
                        <span class="min-w-0"><span class="block text-sm text-muted max-sm:text-accent-content">{{ __('Previous') }}</span><span class="block truncate max-sm:sr-only">{{ $previous->title }}</span></span>
                    </a>
                @endif
            </div>
            <div role="status">
                @include('livewire.content.completion', ['tickMethod' => 'toggleComplete'])
            </div>
            <div class="min-w-0">
                @if ($next)
                    <a href="{{ route('activities.show', $next) }}" wire:navigate rel="next" class="flex min-h-11 items-center justify-end gap-1 rounded-sm text-end text-accent-content hover:underline">
                        <span class="min-w-0"><span class="block text-sm text-muted max-sm:text-accent-content">{{ __('Next') }}</span><span class="block truncate max-sm:sr-only">{{ $next->title }}</span></span>
                        <flux:icon.chevron-right variant="mini" class="shrink-0 rtl:rotate-180" aria-hidden="true" />
                    </a>
                @endif
            </div>
        </nav>
    </x-sticky-footer>
    @endif
</div>
