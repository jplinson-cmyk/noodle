@php
    $single = $only !== null ? $sections->firstWhere('id', $only) : null;
    $canSort = $editing && $single === null;
    [$general, $rest] = $sections->partition(fn ($section) => $section->isGeneral());
    $closable = $rest->pluck('id')->values();
    $courses = Route::has('my.courses') ? 'my.courses' : 'courses.index';
@endphp

<div
    x-data="{
        @include('livewire.content.collapsing')
        pickAll(rows) {
            const others = $wire.picked.filter((row) => ! rows.includes(row));
            $wire.picked = others.length + rows.length === $wire.picked.length ? others : [...others, ...rows];
        },
    }"
    x-on:sections-collapsed.window="collapsed = $event.detail"
>
    <x-page-header :title="$single ? $single->title : $course->title" :breadcrumbs="$single ? [
        ['label' => __('My courses'), 'url' => route($courses)],
        ['label' => $course->code, 'url' => route('courses.show', $course)],
        ['label' => $single->title, 'url' => null],
    ] : [
        ['label' => __('My courses'), 'url' => route($courses)],
        ['label' => $course->code, 'url' => null],
    ]" />

    <x-course-nav :course="$course" />

    <p class="sr-only" role="status">{{ $announcement }}</p>

    @if ($staff && ! $course->is_published)
        <x-alert tone="warning" class="mb-4">{{ __('This course is hidden from students.') }}</x-alert>
    @endif

    @if ($learner && $course->hasEnded())
        <x-alert class="mb-4">{{ __('This course has ended. You can still read everything, but not add new work.') }}</x-alert>
    @endif

    @if ($kept)
        <x-alert tone="warning" role="alert" class="mb-4" wire:key="kept-{{ $kept->id }}">
            <p class="font-bold">{{ __(':title was not deleted', ['title' => $kept->title]) }}</p>
            <p>
                {{ match (true) {
                    $kept->type === App\Content\SubsectionType::KEY => __('It still has activities in it. Move or delete them first.'),
                    ! $types->has($kept->type) => __('Its add-on is turned off or not installed, so Noodle cannot see whether it holds work.'),
                    default => __('It already holds work, posts or marks.'),
                } }}
                {{ $kept->is_visible ? __('You can hide it instead: students stop seeing it and nothing is lost.') : __('It is hidden, so students cannot see it.') }}
            </p>
            @if ($kept->is_visible)
                <flux:button size="sm" class="mt-2" wire:click="toggleActivity({{ $kept->id }})">{{ __('Hide it') }}</flux:button>
            @endif
        </x-alert>
    @endif

    @if ($progress && $progress['tracked'] > 0 && ! $single)
        <x-progress
            class="mb-4"
            :value="100 * $progress['completed'] / $progress['tracked']"
            :label="__(':done of :all done', ['done' => $progress['completed'], 'all' => $progress['tracked']])"
        />
    @endif

    @if ($learner && ! $single)
        {{-- A new key after each tick, because that can finish the course. --}}
        <livewire:course-tools.course-status :course="$course" :key="'status-'.($progress['completed'] ?? 0)" />
    @endif

    @if ($editing || ($closable->isNotEmpty() && ! $single && ! $summaries))
        <div class="mb-2 flex min-h-8 flex-wrap items-center justify-end gap-x-4 gap-y-2">
            @if ($editing)
                <flux:button size="sm" variant="ghost" icon="pencil-square" wire:click="toggleBulk" :aria-pressed="$bulk ? 'true' : 'false'">{{ __('Bulk actions') }}</flux:button>
            @endif
            @if ($closable->isNotEmpty() && ! $single && ! $summaries)
                @include('livewire.content.collapse-all')
            @endif
        </div>
    @endif

    @foreach ($general as $section)
        @include('livewire.content.course-section')
    @endforeach

    @if ($sections->isEmpty())
        <x-empty-state icon="book-open" :title="__('This course is empty')">
            {{ $editing ? __('Add a section to start building it.') : ($canEdit ? __('Turn on edit mode to start building it.') : __('Your teacher has not added anything yet.')) }}
        </x-empty-state>
    @endif

    {{-- A plugin may show the sections another way when the page only lists them. --}}
    @php $sectionList = $summaries ? collect(App\Support\Modules::get('section_list'))->first(fn (array $one) => $one['when']($course)) : null; @endphp
    @if ($sectionList)
        @include($sectionList['view'], ['sections' => $rest])
    @else
        <div @if ($canSort) wire:sort="sortSection" wire:sort:config="{ handle: '[data-section-handle]' }" @endif>
            @foreach ($rest as $section)
                @include('livewire.content.course-section')
            @endforeach
        </div>
    @endif

    @if ($canSort)
        <flux:button class="mt-4 w-full" icon="plus" wire:click="addSection">{{ __('Add section') }}</flux:button>
    @endif

    @if ($single)
        @include('livewire.content.section-links')
    @endif

    @if ($deletedSections->isNotEmpty() || $deletedActivities->isNotEmpty())
        <details class="mt-8 rounded-md border border-line bg-surface p-4">
            <summary class="cursor-pointer font-bold">{{ __('Deleted items') }} ({{ $deletedSections->count() + $deletedActivities->count() }})</summary>
            <ul class="mt-3 divide-y divide-line">
                @foreach ($deletedSections as $deleted)
                    <li class="flex items-center justify-between gap-3 py-2" wire:key="deleted-section-{{ $deleted->id }}">
                        <span class="min-w-0 break-words">{{ $deleted->title }} <span class="text-sm text-muted">({{ __('Section') }})</span></span>
                        <flux:button size="sm" wire:click="restoreSection({{ $deleted->id }})" :aria-label="__('Restore :title', ['title' => $deleted->title])">{{ __('Restore') }}</flux:button>
                    </li>
                @endforeach
                @foreach ($deletedActivities as $deleted)
                    <li class="flex items-center justify-between gap-3 py-2" wire:key="deleted-activity-{{ $deleted->id }}">
                        <span class="min-w-0 break-words">{{ $deleted->title }} <span class="text-sm text-muted">({{ $types->get($deleted->type)?->label() ?? $deleted->type }})</span></span>
                        <flux:button size="sm" wire:click="restoreActivity({{ $deleted->id }})" :aria-label="__('Restore :title', ['title' => $deleted->title])">{{ __('Restore') }}</flux:button>
                    </li>
                @endforeach
            </ul>
        </details>
    @endif

    @if ($editing)
        @if ($bulk)
            <x-sticky-footer>
                <div class="flex w-full flex-wrap items-center gap-2" role="region" aria-label="{{ __('Bulk actions') }}">
                    <span role="status" x-text="@js(__(':count selected')).replace(':count', $wire.picked.length)"></span>
                    <flux:button size="sm" variant="ghost" icon="x-mark" class="me-auto" wire:click="toggleBulk" :aria-label="__('Close bulk actions')" />
                    @foreach ([
                        ['eye', __('Show'), 'bulkShow(true)'],
                        ['eye-slash', __('Hide'), 'bulkShow(false)'],
                        ['document-duplicate', __('Duplicate'), 'bulkDuplicate()'],
                        ['arrows-up-down', __('Move'), "openMove(\$wire.picked[0].split('-')[0])"],
                    ] as [$icon, $label, $call])
                        <flux:button size="sm" variant="ghost" :icon="$icon" x-on:click="$wire.{!! $call !!}" x-bind:disabled="$wire.picked.length === 0">{{ $label }}</flux:button>
                    @endforeach
                    <flux:button size="sm" variant="ghost" icon="trash" wire:click="bulkDelete" wire:confirm="{{ __('Delete everything you selected? You can restore it later.') }}" x-bind:disabled="$wire.picked.length === 0">{{ __('Delete') }}</flux:button>
                </div>
            </x-sticky-footer>
        @endif

        @include('livewire.content.chooser')
        @include('livewire.content.move-dialog')

        <flux:modal name="section-form" class="w-full max-w-2xl">
            <form wire:submit="saveSection" class="space-y-6">
                <flux:heading level="2" size="lg">{{ __('Section settings') }}</flux:heading>

                @php $edited = $sectionId ? $all->firstWhere('id', $sectionId) : null; @endphp
                <flux:input wire:model="sectionTitle" :label="__('Section name')" maxlength="200"
                    :description:trailing="__('Leave it empty to use the default name: :name', ['name' => $edited?->defaultTitle()])" />
                <x-markdown-editor wire:model="sectionSummary" :label="__('Description')" />

                @if ($edited && ! $edited->isGeneral())
                    <x-form-section :title="__('Restrict access')" :open="$edited->availability !== null">
                        @include(App\Availability\Availability::editorView)
                    </x-form-section>
                @endif

                <div class="flex justify-end gap-2">
                    <flux:modal.close>
                        <flux:button>{{ __('Cancel') }}</flux:button>
                    </flux:modal.close>
                    <flux:button type="submit" variant="primary">{{ __('Save changes') }}</flux:button>
                </div>
            </form>
        </flux:modal>
    @endif
</div>
