<x-block :title="__('Timeline')">
    @if ($noCourses)
        <p class="text-muted">{{ __('You are not in a course yet.') }} <a href="{{ route('courses.index') }}" wire:navigate class="text-accent-content hover:underline">{{ __('Browse courses') }}</a></p>
    @else
        <div class="mb-4 flex flex-wrap items-center gap-2">
            <flux:dropdown>
                <flux:button icon:trailing="chevron-down" :aria-label="__('Filter the timeline: :now', ['now' => $filters[$filter]])">{{ $filters[$filter] }}</flux:button>
                <flux:menu>
                    @foreach ($filters as $value => $label)
                        <flux:menu.item wire:click="choose('filter', '{{ $value }}')" :icon="$filter === $value ? 'check' : null" :aria-current="$filter === $value ? 'true' : null">{{ $label }}</flux:menu.item>
                        @if ($value === 'overdue')<flux:menu.separator />@endif
                    @endforeach
                </flux:menu>
            </flux:dropdown>
            <flux:dropdown>
                <flux:button icon:trailing="chevron-down" :aria-label="__('Sort the timeline: :now', ['now' => $sorts[$sort]])">{{ $sorts[$sort] }}</flux:button>
                <flux:menu>
                    @foreach ($sorts as $value => $label)
                        <flux:menu.item wire:click="choose('sort', '{{ $value }}')" :icon="$sort === $value ? 'check' : null" :aria-current="$sort === $value ? 'true' : null">{{ $label }}</flux:menu.item>
                    @endforeach
                </flux:menu>
            </flux:dropdown>
            <flux:input type="search" wire:model.live.debounce.300ms="search" icon="magnifying-glass" class="w-full sm:ms-auto sm:w-64 xl:w-96" :placeholder="__('Search by activity type or name')" :aria-label="__('Search by activity type or name')" />
        </div>

        <div wire:loading.class="opacity-60">
            @if ($sort === 'dates')
                @forelse ($days as $date => $rows)
                    <section class="not-first:mt-5">
                        <h3 class="text-base font-bold">{{ $date === '' ? __('No due date') : $rows->first()['local']->translatedFormat('l, j F Y') }}</h3>
                        <ul class="divide-y divide-line">
                            @foreach ($rows as $row)
                                @include('livewire.home.blocks.timeline-row')
                            @endforeach
                        </ul>
                    </section>
                @empty
                    @include('livewire.home.blocks.timeline-empty')
                @endforelse
                @if ($more)
                    <flux:button wire:click="showMore" class="mt-4">{{ __('Show more activities') }}</flux:button>
                @endif
            @else
                @foreach ($courses as $group)
                    <section class="not-first:mt-6" wire:key="timeline-course-{{ $group['course']->id }}">
                        <h3 class="text-base font-bold wrap-anywhere"><a href="{{ route('courses.show', $group['course']) }}" wire:navigate class="text-accent-content hover:underline">{{ $group['course']->title }}</a></h3>
                        @if ($group['rows']->isEmpty())
                            <p class="mt-1 text-sm text-muted">{{ __('No upcoming activities due') }}</p>
                        @else
                            <ul class="divide-y divide-line">
                                @foreach ($group['rows'] as $row)
                                    @include('livewire.home.blocks.timeline-row')
                                @endforeach
                            </ul>
                        @endif
                        @if ($group['more'])
                            <flux:button size="sm" wire:click="openCourse({{ $group['course']->id }})" class="mt-2">{{ __('Show more activities') }}<span class="sr-only">: {{ $group['course']->title }}</span></flux:button>
                        @endif
                    </section>
                @endforeach
            @endif
        </div>
    @endif
</x-block>
