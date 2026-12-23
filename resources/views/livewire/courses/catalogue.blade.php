<div class="space-y-6">
    <x-page-header :title="__('Courses')">
        @can('create', App\Models\Course::class)
            <x-slot:actions>
                <flux:button variant="primary" icon="plus" :href="route('courses.create')" wire:navigate>{{ __('Add a new course') }}</flux:button>
            </x-slot:actions>
        @endcan
    </x-page-header>

    <div role="search" class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <flux:input type="search" wire:model.live.debounce.300ms="search" :label="__('Search')" :placeholder="__('Title or code')" icon="magnifying-glass" />

        <flux:select wire:model.live="category" :label="__('Category')">
            <option value="">{{ __('All categories') }}</option>
            @foreach ($categories as $id => $name)
                <option value="{{ $id }}">{{ $name }}</option>
            @endforeach
        </flux:select>

        @if ($manages)
            <flux:select wire:model.live="status" :label="__('Status')">
                <option value="">{{ __('Published and draft') }}</option>
                <option value="published">{{ __('Published') }}</option>
                <option value="draft">{{ __('Draft') }}</option>
                <option value="deleted">{{ __('Deleted') }}</option>
            </flux:select>
        @endif
    </div>

    @if ($courses->isEmpty())
        <x-empty-state icon="book-open" :title="__('No courses found')">
            {{ $search !== '' || $category !== '' || $status !== '' ? __('Try a different search or filter.') : __('Courses you can open or join will appear here.') }}
        </x-empty-state>
    @else
        <ul class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            @foreach ($courses as $course)
                @php
                    $role = auth()->user()->roleIn($course);
                    $canOpen = ! $course->trashed() && auth()->user()->can('view', $course);
                    $cover = $course->files->last();
                    $teachers = $course->enrolments->pluck('user.name')->filter()->join(', ');
                @endphp

                <li wire:key="course-{{ $course->id }}">
                    <x-card class="flex h-full flex-col gap-3">
                        @if ($cover && ! $course->trashed())
                            <img src="{{ route('files.show', $cover) }}" alt="" loading="lazy" class="aspect-video w-full rounded-md object-cover" />
                        @endif

                        <div class="flex flex-wrap items-center gap-2">
                            <span class="text-sm">{{ $course->code }}</span>
                            @if ($course->trashed())
                                <x-badge tone="danger">{{ __('Deleted') }}</x-badge>
                            @elseif (! $course->is_published)
                                <x-badge tone="warning">{{ __('Draft') }}</x-badge>
                            @endif
                            @if ($role)
                                <x-badge tone="info">{{ $role->label() }}</x-badge>
                            @endif
                        </div>

                        <div>
                            <flux:heading level="2" size="lg">{{ $course->title }}</flux:heading>
                            <flux:text>{{ $course->category->name }}</flux:text>
                            @if ($teachers !== '')
                                <flux:text>{{ __('Taught by :names', ['names' => $teachers]) }}</flux:text>
                            @endif
                        </div>

                        @if ($course->summary)
                            <flux:text class="line-clamp-3">{{ Str::limit(html_entity_decode(strip_tags((string) App\Support\Markdown::render($course->summary))), 200) }}</flux:text>
                        @endif

                        <div class="mt-auto">
                            @if ($course->trashed())
                                <flux:button wire:click="restore({{ $course->id }})" :aria-label="__('Restore :course', ['course' => $course->title])">{{ __('Restore') }}</flux:button>
                            @elseif ($canOpen)
                                <flux:button :href="route('courses.show', $course)" :aria-label="__('Open :course', ['course' => $course->title])" wire:navigate>{{ __('Open') }}</flux:button>
                            @elseif ($role)
                                <flux:text>{{ __('Starts on') }} <x-datetime :value="$course->starts_at" /></flux:text>
                            @else
                                <flux:button variant="primary" :href="route('courses.join', $course)" :aria-label="__('Join :course', ['course' => $course->title])" wire:navigate>{{ __('Join') }}</flux:button>
                            @endif
                        </div>
                    </x-card>
                </li>
            @endforeach
        </ul>

        <flux:pagination :paginator="$courses" />
    @endif
</div>
