<div>
    <x-page-header :title="__('Import')" :breadcrumbs="[['label' => __('My courses'), 'url' => route('my.courses')], ['label' => $course->code, 'url' => route('courses.show', $course)], ['label' => __('Import'), 'url' => null]]">
        {{ __('Adds sections and activities of another course to the end of this one. Nothing here is replaced.') }}
    </x-page-header>

    <x-course-nav :course="$course" />

    @if ($result)
        <x-alert tone="success" class="mb-4">
            {{ __('Import finished: :sections sections and :activities activities were added.', ['sections' => $result['sections'], 'activities' => $result['activities']]) }}
        </x-alert>
        @if ($result['skipped'])
            <x-alert tone="warning" class="mb-4">{{ __('These could not be copied, because their settings are no longer allowed or their add-on is not here: :titles', ['titles' => implode(', ', $result['skipped'])]) }}</x-alert>
        @endif
        <ul class="mb-4 list-disc space-y-1 ps-5">
            <li>{{ __('Dates were kept, so check when each activity opens and is due.') }}</li>
            <li>{{ __('An access rule about something you did not import keeps students out until you change it.') }}</li>
        </ul>
        <flux:button variant="primary" :href="route('courses.show', $course)" wire:navigate>{{ __('Continue') }}</flux:button>
    @elseif ($ticket)
        <x-alert role="status" wire:poll.3s="arrive">
            {{ __('The import is running. The result appears here. You can also leave this page: the new sections appear in the course when it is done.') }}
        </x-alert>
    @else
        @if ($failed)
            <x-alert tone="danger" role="alert" class="mb-4">{{ __('The import did not work, and nothing was added. Try again, or choose fewer activities.') }}</x-alert>
        @endif

        <ol class="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            @foreach ([__('Course'), __('Include'), __('Sections and activities'), __('Confirmation')] as $index => $name)
                <li @if ($step === $index + 1) aria-current="step" @endif @class(['font-semibold' => $step === $index + 1, 'text-muted' => $step !== $index + 1])>{{ $index + 1 }}. {{ $name }}</li>
            @endforeach
        </ol>

        <form wire:submit="{{ $step === 4 ? 'import' : 'next' }}">
            @if ($step === 1)
                <flux:input type="search" wire:model.live.debounce.300ms="search" :label="__('Search courses')" icon="magnifying-glass" class="mb-4 max-w-md" />

                @if ($choices->isEmpty())
                    <x-empty-state icon="academic-cap" :title="__('No courses found')">{{ $search !== '' ? __('Try another name.') : __('You can import from courses you teach.') }}</x-empty-state>
                @else
                    <x-table :aria-label="__('Courses to import from')">
                        <x-slot:head>
                            <th scope="col">{{ __('Short name') }}</th>
                            <th scope="col">{{ __('Full name') }}</th>
                        </x-slot:head>
                        @foreach ($choices as $choice)
                            <tr wire:key="course-{{ $choice->id }}">
                                <td>
                                    <label class="flex min-h-8 items-center gap-2">
                                        <input type="radio" wire:model="sourceId" name="source" value="{{ $choice->id }}" />
                                        {{ $choice->code }}
                                    </label>
                                </td>
                                <td>{{ $choice->title }}</td>
                            </tr>
                        @endforeach
                    </x-table>
                    @if ($choices->count() === 50)
                        <p class="mt-2 text-sm text-muted">{{ __('Only the first 50 are shown. Search to find another.') }}</p>
                    @endif
                @endif
                <flux:error name="sourceId" />
            @elseif ($step === 2)
                <div class="space-y-3">
                    <flux:checkbox wire:model="activities" :label="__('Include activities and resources')" />
                    <flux:checkbox wire:model="names" :label="__('Include section names and descriptions')" />
                    <flux:checkbox wire:model="visibility" :label="__('Include which sections are hidden')" />
                    <flux:checkbox wire:model="groups" :label="__('Include groups and groupings')" :description="__('Without the people in them. A group with the same name is used as it is.')" />
                    <flux:checkbox wire:model="gradebook" :label="__('Include grade categories and manual grade items')" :description="__('Without any marks. One with the same name is used as it is.')" />
                </div>
            @elseif ($step === 3)
                <div class="mb-4 flex flex-wrap gap-2">
                    <flux:button size="sm" wire:click="selectAll(true)">{{ __('Select all') }}</flux:button>
                    <flux:button size="sm" wire:click="selectAll(false)">{{ __('Select none') }}</flux:button>
                </div>
                <flux:error name="sectionIds" />
                <div class="space-y-4">
                    @foreach ($this->schema as $section)
                        <x-card wire:key="section-{{ $section->id }}">
                            <flux:checkbox wire:model="sectionIds" :value="(string) $section->id" :label="$section->title" />
                            @if ($activities)
                                <div class="mt-3 space-y-2 border-s border-line ps-4">
                                    @forelse ($section->activities as $activity)
                                        <flux:checkbox wire:model="activityIds" :value="(string) $activity->id" :label="$activity->title" wire:key="activity-{{ $activity->id }}" />
                                    @empty
                                        <p class="text-sm text-muted">{{ __('No activities') }}</p>
                                    @endforelse
                                </div>
                            @endif
                        </x-card>
                    @endforeach
                </div>
                <p class="mt-3 text-sm text-muted">{{ __('An activity is only added together with its section. What is in General goes to General here.') }}</p>
            @else
                <x-card>
                    <dl class="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                        <dt class="font-medium">{{ __('From') }}</dt>
                        <dd>{{ $this->source->title }} ({{ $this->source->code }})</dd>
                        <dt class="font-medium">{{ __('To') }}</dt>
                        <dd>{{ $course->title }} ({{ $course->code }})</dd>
                        <dt class="font-medium">{{ __('Include') }}</dt>
                        <dd>{{ collect([__('activities') => $activities, __('section names') => $names, __('hidden sections') => $visibility, __('groups') => $groups, __('grade categories and items') => $gradebook])->filter()->keys()->join(', ') ?: __('Nothing extra') }}</dd>
                    </dl>
                    <ul class="mt-4 space-y-2">
                        @foreach ($this->schema->whereIn('id', $sectionIds) as $section)
                            <li wire:key="confirm-{{ $section->id }}">
                                <span class="font-medium">{{ $section->title }}</span>
                                @if ($activities && ($chosen = $section->activities->whereIn('id', $activityIds))->isNotEmpty())
                                    <span class="text-sm text-muted">{{ $chosen->pluck('title')->join(', ') }}</span>
                                @endif
                            </li>
                        @endforeach
                    </ul>
                </x-card>
                <p class="mt-3 text-sm text-muted">{{ __('Student work, marks and posts are never copied.') }}</p>
            @endif

            <x-sticky-footer>
                <div class="flex flex-wrap gap-2">
                    @if ($step > 1)
                        <flux:button wire:click="back">{{ __('Previous') }}</flux:button>
                    @endif
                    <flux:button type="submit" variant="primary">{{ $step === 4 ? __('Perform import') : __('Next') }}</flux:button>
                    <flux:button :href="route('courses.show', $course)" wire:navigate>{{ __('Cancel') }}</flux:button>
                </div>
            </x-sticky-footer>
        </form>
    @endif
</div>
